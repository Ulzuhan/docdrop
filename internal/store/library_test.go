package store

import (
	"fmt"
	"sync"
	"testing"
	"time"
)

func seedLibrary(t testing.TB, count int) *Store {
	t.Helper()
	s, err := Open(Config{Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	now := time.Now()
	for i := 0; i < count; i++ {
		id := fmt.Sprintf("%018x", i)
		if err := s.CrearEntrada(id); err != nil {
			t.Fatal(err)
		}
		if err := s.SetOrigin(id, ""); err != nil {
			t.Fatal(err)
		}
		if err := s.EscribirMeta(&Meta{ID: id, Owner: fmt.Sprintf("user:%d", i%4), UploadedAt: ms(now), ExpiresAt: ms(now.Add(time.Hour)), Size: 256, OriginalName: "notes.txt", MimeType: "text/plain"}); err != nil {
			t.Fatal(err)
		}
	}
	return s
}

func TestLibrarySnapshotsUnderMutation(t *testing.T) {
	s := seedLibrary(t, 32)
	var wg sync.WaitGroup
	for n := range 4 {
		owner := fmt.Sprintf("user:%d", n)
		initial := s.OwnerLibrary(owner)
		if len(initial) != 8 {
			t.Fatalf("wanted 8 entries, got %d", len(initial))
		}
		id := initial[0].ID
		initial[0].Owner = ""
		wg.Go(func() {
			for i := range 25 {
				if err := s.Favorite(id, owner, i%2 == 0); err != nil {
					t.Error(err)
					return
				}
				snapshot := s.OwnerLibrary(owner)
				if len(snapshot) != 8 || snapshot[0].ID != id || snapshot[0].Favorite != (i%2 == 0) {
					t.Error("stale or missing entry")
					return
				}
				for _, f := range snapshot {
					if f.Owner != owner {
						t.Error("cross-account snapshot")
						return
					}
				}
			}
		})
	}
	wg.Wait()
}

// The in-memory index is disposable. Access and revocation must be identical
// after reopening the same store, even when no library scan has run yet.
func TestLibraryAcrossRestarts(t *testing.T) {
	s := seedLibrary(t, 5)
	const owner = "user:0"
	items := s.OwnerLibrary(owner)
	if len(items) != 2 {
		t.Fatalf("expected two files, got %d", len(items))
	}
	a, b := items[0], items[1]
	if err := s.Favorite(a.ID, owner, true); err != nil {
		t.Fatal(err)
	}
	if err := s.SetOrigin(b.ID, "test-request"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ChangePolicy(a.ID, owner, LinkPolicy{IfExpiresAt: a.ExpiresAt, MaxDownloads: 2}); err != nil {
		t.Fatal(err)
	}
	set, err := s.NewBundle(owner, []string{a.ID, b.ID}, 1)
	if err != nil {
		t.Fatal(err)
	}
	alias := set.Alias(0)
	id, _ := s.ResolveLink(alias)
	claim, err := s.Reclamar(id, true)
	if err != nil {
		t.Fatal(err)
	}
	if err := claim.Hecho(true); err != nil {
		t.Fatal(err)
	}

	reopen := func() {
		t.Helper()
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		s, err = Open(Config{Dir: s.dir})
		if err != nil {
			t.Fatal(err)
		}
	}
	reopen()
	defer func() {
		if s != nil {
			_ = s.Close()
		}
	}()
	if id, deadline := s.ResolveLink(alias); id != a.ID || deadline != set.Expires {
		t.Fatal("group member changed after restart")
	}
	items = s.OwnerLibrary(owner)
	if len(items) != 2 || items[0].ID != a.ID || !items[0].Favorite || items[0].MaxDownloads != 2 || items[0].DownloadCount != 1 {
		t.Fatal("favorite or spent download lost")
	}
	if items[1].ID != b.ID || items[1].Origin != "received" || items[1].RequestID != RequestID("test-request") {
		t.Fatal("guest origin lost")
	}
	if err := s.RevokeBundle(owner, set.Key); err != nil {
		t.Fatal(err)
	}
	reopen()
	if id, _ := s.ResolveLink(alias); id != "" || s.PublicBundle(set.Key) != nil || len(s.Bundles(owner)) != 0 {
		t.Fatal("revoked group accessible after restart")
	}
	if m := s.LeerMeta(a.ID); m == nil || m.DownloadCount != 1 || !m.Disponible(s.Ahora()) {
		t.Fatal("revocation changed the original file")
	}
}

// This isolates the cost of enumerating owner metadata. It excludes network,
// authentication, JSON response formatting and initial filesystem creation.
func BenchmarkOwnerLibrary(b *testing.B) {
	s := seedLibrary(b, 1000)
	const owner = "user:1"
	b.Run("directory-scan", func(b *testing.B) {
		for b.Loop() {
			n := 0
			for _, f := range s.ListarMeta() {
				if f.Owner == owner {
					n++
				}
			}
			if n != 250 {
				b.Fatal(n)
			}
		}
	})
	b.Run("warm-index", func(b *testing.B) {
		_ = s.OwnerLibrary(owner)
		for b.Loop() {
			if len(s.OwnerLibrary(owner)) != 250 {
				b.Fatal("incomplete index")
			}
		}
	})
}
