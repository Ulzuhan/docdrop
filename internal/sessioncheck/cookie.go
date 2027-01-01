package sessioncheck

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
)

// CheckCookie is called only AFTER the tool validates its original signature,
// expiration, local revocations and account. The subject always comes from
// that validation, never from the untrusted selector or a request parameter.
func (c *Client) CheckCookie(ctx context.Context, sub, verified string) (bool, error) {
	if c == nil {
		return true, nil
	}
	payload, _, ok := strings.Cut(verified, ".")
	if !ok {
		return false, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(payload)
	var claims struct {
		SID string `json:"sid"`
	}
	if err != nil || json.Unmarshal(raw, &claims) != nil {
		return false, nil
	}
	return c.Check(ctx, sub, claims.SID)
}

// CookieMark is a revocation key, never a session credential. The cookie is
// signed and has been verified by the caller before a mark may be written.
func CookieMark(token string) string {
	sum := sha256.Sum256([]byte("local-session-v1\x00" + token))
	return "cookie-v1:" + base64.RawURLEncoding.EncodeToString(sum[:])
}
