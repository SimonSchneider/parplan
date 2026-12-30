// Package app puts the parts of the server together, wherever it runs.
package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/simonschneider/parplan/internal/auth"
	"github.com/simonschneider/parplan/internal/passkey"
	"github.com/simonschneider/parplan/internal/server"
	"github.com/simonschneider/parplan/internal/store"
	"github.com/simonschneider/parplan/web"
)

// Config is everything that can be set.
type Config struct {
	Addr string
	DB   string // file
	Auth auth.Config
}

// LoadConfig reads the settings from the environment.
func LoadConfig() (Config, error) {
	var errs []error
	required := func(name string) string {
		v := os.Getenv(name)
		if v == "" {
			errs = append(errs, fmt.Errorf("%s is not set", name))
		}
		return v
	}
	c := Config{
		Addr: Address(),
		DB:   DatabasePath(),
		Auth: auth.Config{
			Issuer:       os.Getenv("PARPLAN_OIDC_ISSUER"),
			ClientID:     os.Getenv("PARPLAN_OIDC_CLIENT_ID"),
			ClientSecret: os.Getenv("PARPLAN_OIDC_CLIENT_SECRET"),
			SetupCode:    os.Getenv("PARPLAN_SETUP_CODE"),
		},
	}
	for name, into := range map[string]*string{"PARPLAN_OIDC_CLIENT_SECRET_FILE": &c.Auth.ClientSecret, "PARPLAN_SETUP_CODE_FILE": &c.Auth.SetupCode} {
		if file := os.Getenv(name); file != "" {
			b, err := os.ReadFile(file)
			if err != nil {
				errs = append(errs, err)
			}
			*into = strings.TrimSpace(string(b))
		}
	}
	if raw := required("PARPLAN_URL"); raw != "" {
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || strings.Trim(u.Path, "/") != "" {
			errs = append(errs, fmt.Errorf("PARPLAN_URL must look like https://plan.example.com, got %q", raw))
		}
		c.Auth.PublicURL = u
	}
	switch v := envOr("PARPLAN_PASSKEYS", "off"); v {
	case "on":
		if c.Auth.PublicURL != nil && c.Auth.PublicURL.Host != "" {
			site, err := passkey.NewSite(c.Auth.PublicURL)
			if err != nil {
				errs = append(errs, fmt.Errorf("PARPLAN_URL: %w", err))
			}
			c.Auth.Passkeys = &site
		}
	case "off":
	default:
		errs = append(errs, fmt.Errorf("PARPLAN_PASSKEYS must be on or off, got %q", v))
	}
	if os.Getenv("PARPLAN_PASSKEYS") != "on" || c.Auth.Issuer != "" || c.Auth.ClientID != "" {
		required("PARPLAN_OIDC_ISSUER")
		required("PARPLAN_OIDC_CLIENT_ID")
	}
	if n := len(c.Auth.SetupCode); n > 0 && n < auth.MinSetupCode {
		// Nothing else keeps strangers from trying codes.
		errs = append(errs, fmt.Errorf("PARPLAN_SETUP_CODE must have at least %d characters", auth.MinSetupCode))
	}
	ttl, err := time.ParseDuration(envOr("PARPLAN_SESSION_TTL", "2160h"))
	if err != nil || ttl <= 0 {
		errs = append(errs, errors.New("PARPLAN_SESSION_TTL must be a duration such as 720h"))
	}
	c.Auth.SessionTTL = ttl
	return c, errors.Join(errs...)
}

// DatabasePath is where the database is.
func DatabasePath() string { return envOr("PARPLAN_DB", "parplan.db") }

// Address is what to listen on.
func Address() string { return envOr("PARPLAN_ADDR", ":8080") }

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// New returns what handles requests. Live updates end with done.
func New(done context.Context, cfg Config, st *store.Store) (http.Handler, error) {
	return server.New(done, st, auth.New(cfg.Auth, st), cfg.Auth.PublicURL, web.Files())
}

// Recover makes a link that lets someone who lost their passkeys add a new one,
// given their name, email address or id. It returns what to tell whoever asked.
func Recover(ctx context.Context, cfg Config, st *store.Store, who string) (string, error) {
	if cfg.Auth.Passkeys == nil {
		return "", errors.New("this only helps with passkeys, and PARPLAN_PASSKEYS isn't on")
	}
	users, err := st.FindUsers(ctx, who)
	if err != nil {
		return "", err
	}
	switch len(users) {
	case 0:
		return "", fmt.Errorf("there's nobody called %q", who)
	case 1:
	default:
		var ids strings.Builder
		for _, u := range users {
			fmt.Fprintf(&ids, "\n  %s  %s %s", u.ID, u.Name, u.Email)
		}
		return "", fmt.Errorf("several people are called %q. Use one of these ids instead:%s", who, ids.String())
	}
	token, err := st.CreatePasskeyLink(ctx, users[0].ID, store.RecoveryLinkTTL)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("Send this link to %s only. It lets whoever opens it into the account, once, for 24 hours:\n\n  %s", users[0].Name, cfg.Auth.PublicURL.JoinPath("passkey", token)), nil
}
