// Package outbound makes the server's requests to the login provider. How
// depends on where the server runs.
package outbound

import "net/http"

// Default makes requests with JavaScript's fetch.
func Default() http.RoundTripper { return fetch{} }

type fetch struct{}

func (fetch) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	// Leaves redirects to http.Client, which has rules for them.
	r.Header.Set("js.fetch:redirect", "manual")
	return http.DefaultTransport.RoundTrip(r)
}
