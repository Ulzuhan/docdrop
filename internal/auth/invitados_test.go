package auth

import (
	"sync"
	"testing"
	"time"
)

func TestRevocationAndConcurrentGuestUploads(t *testing.T) {
	g := NuevosInvitados(t.TempDir(), time.Now)
	link, err := g.Crear(1, "Guest", "owner")
	if err != nil {
		t.Fatal(err)
	}
	var workers sync.WaitGroup
	for range 25 {
		workers.Add(1)
		go func() { defer workers.Done(); g.Anotar(link.Token) }()
	}
	workers.Wait()
	if got := g.Valido(link.Token); got == nil || got.UploadCount != 25 {
		t.Fatalf("lost a concurrent update: %+v", got)
	}
	for range 30 {
		workers.Add(1)
		go func() { defer workers.Done(); g.Anotar(link.Token) }()
	}
	if !g.Revocar(link.Token) {
		t.Fatal("revocation failed")
	}
	workers.Wait()
	g.Anotar(link.Token)
	if g.Valido(link.Token) != nil {
		t.Fatal("late upload restored revoked link")
	}
}
