package auth

import (
	"bytes"
	"os"
	"sync"
	"testing"
	"time"
)

func TestConcurrentLoginPreservesLibrary(t *testing.T) {
	c := NuevasCuentas(t.TempDir(), time.Now)
	id := Identidad{Sub: "example", Email: "owner@example.invalid"}
	const count = 32
	var wg sync.WaitGroup
	start := make(chan struct{})
	users := make([]*Usuario, count)
	for n := range count {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			for range 3 {
				previous := users[n]
				u, err := c.Registrar(id)
				if err != nil || u == nil {
					t.Errorf("login: %v", err)
					return
				}
				users[n] = u
				if previous != nil && previous.ID != u.ID {
					t.Error("identity changed")
				}
				if c.PorID(u.ID) == nil || c.PorSub(id.Sub) == nil {
					t.Error("unreadable during login")
				}
			}
		}()
	}
	close(start)
	wg.Wait()
	owner := c.PorSub(id.Sub)
	for _, u := range users {
		if u == nil || owner == nil || u.ID == "" || u.ID != owner.ID {
			t.Fatalf("one identity produced multiple ids")
		}
	}
}

func TestUnreadableIdentityIsNotOverwritten(t *testing.T) {
	c := NuevasCuentas(t.TempDir(), time.Now)
	id := Identidad{Sub: "example", Email: "owner@example.invalid"}
	if _, err := c.Registrar(id); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{"{", "{}", `{"id":"another","oidcSub":"different"}`} {
		if err := os.WriteFile(c.ruta(id.Sub), []byte(invalid), 0640); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Registrar(id); err == nil {
			t.Fatal("replaced an existing identity")
		}
		got, err := os.ReadFile(c.ruta(id.Sub))
		if err != nil || !bytes.Equal(got, []byte(invalid)) {
			t.Fatal("overwrote previous data")
		}
	}
}
