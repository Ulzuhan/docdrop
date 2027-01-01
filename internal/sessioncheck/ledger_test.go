package sessioncheck

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLedger(t *testing.T) {
	path := filepath.Join(t.TempDir(), "revocaciones.json")
	now := time.Now()
	makeLedger := func() *Ledger {
		return &Ledger{Path: path, Now: func() time.Time { return now }, Lifetime: 25 * time.Hour}
	}
	a := makeLedger()
	one, two := CookieMark("session-A"), CookieMark("session-B")
	if one == two || one == "session-A" {
		t.Fatal("key")
	}
	if v, e := a.Revoked(one, 0); e != nil || v {
		t.Fatal("initial state")
	}
	if err := a.Revoke("old"); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Minute)
	if err := a.Revoke(one); err != nil {
		t.Fatal(err)
	}
	a = makeLedger()
	if v, e := a.Revoked(one, 0); e != nil || !v {
		t.Fatal("restart")
	}
	if v, e := a.Revoked(two, 0); e != nil || v {
		t.Fatal("unrelated session")
	}
	if v, e := a.Revoked("old", 0); e != nil || !v {
		t.Fatal("older revocations lost")
	}
	if v, e := a.Revoked("old", now.UnixMilli()); e != nil || v {
		t.Fatal("new sign-in blocked")
	}
	prev, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if f, e := os.Stat(path); e != nil || f.Mode().Perm() != 0600 {
		t.Fatal("permissions")
	}
	for _, data := range []string{`{"x":1,"x":2}`, `null`, `{"x":-1}`, `{"x":1}{}`, `{"x":`} {
		if err = os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		if _, e := a.Revoked(one, 0); e == nil {
			t.Fatal("unreadable state allowed")
		}
		if a.Revoke("other") == nil {
			t.Fatal("overwrote broken state")
		}
		if raw, e := os.ReadFile(path); e != nil || string(raw) != data {
			t.Fatal("altered invalid file")
		}
	}
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err = a.Revoked(one, 0); err == nil {
		t.Fatal("disappearing state")
	}
	if err = os.WriteFile(path, prev, 0600); err != nil {
		t.Fatal(err)
	}
	if v, e := a.Revoked(one, 0); e != nil || !v {
		t.Fatal("repair")
	}
	now = now.Add(26 * time.Hour)
	if e := a.Revoke(two); e != nil {
		t.Fatal(e)
	}
	if v, e := a.Revoked(one, 0); e != nil || v {
		t.Fatal("expired mark")
	}
	if v, e := a.Revoked(two, 0); e != nil || !v {
		t.Fatal("new mark")
	}
}
