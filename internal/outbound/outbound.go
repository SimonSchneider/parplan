//go:build !js

// Package outbound makes the server's requests to the login provider. How
// depends on where the server runs.
package outbound

import "net/http"

// Default makes requests to any address.
func Default() http.RoundTripper { return http.DefaultTransport }
