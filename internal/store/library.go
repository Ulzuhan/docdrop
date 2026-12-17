package store

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

// LibraryEntry is private to the owner. Never put the upload capability in
// meta.json or in a response to a recipient. A distinct sidecar preserves
// the exact session, blob and metadata formats supported by older versions.
type LibraryEntry struct {
	Origin    string `json:"origin,omitempty"`
	RequestID string `json:"requestId,omitempty"`
	Favorite  bool   `json:"favorite,omitempty"`
}

func RequestID(token string) string {
	if token == "" {
		return ""
	}
	h := sha256.Sum256([]byte("docdrop:request:" + token))
	return hex.EncodeToString(h[:16])
}

// Called before publishing the metadata, while the upload owns this entry.
func (s *Store) SetOrigin(id, guest string) error {
	e := LibraryEntry{Origin: "sent"}
	if guest != "" {
		e.Origin = "received"
		e.RequestID = RequestID(guest)
	}
	return s.writeLibrary(id, e)
}

func (s *Store) Library(id string) LibraryEntry {
	dir, err := s.DirEntrada(id)
	if err != nil {
		return LibraryEntry{}
	}
	raw, err := os.ReadFile(filepath.Join(dir, "library.json"))
	var e LibraryEntry
	if err != nil || json.Unmarshal(raw, &e) != nil {
		return LibraryEntry{}
	}
	return e
}

func (s *Store) writeLibrary(id string, e LibraryEntry) error {
	if err := s.abierto(); err != nil {
		return err
	}
	dir, err := s.DirEntrada(id)
	if err != nil {
		return err
	}
	name := filepath.Join(dir, "library.json")
	data, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if err = os.WriteFile(name+".tmp", data, 0600); err != nil {
		return err
	}
	if err = os.Rename(name+".tmp", name); err != nil {
		os.Remove(name + ".tmp")
	} else {
		s.libraryIndex.changed.Add(1)
	}
	return err
}

func (s *Store) Favorite(id, owner string, favorite bool) error {
	if !IDValido(id) || owner == "" {
		return ErrNoEncontrado
	}
	defer s.candados.tomar(id)()
	m := s.LeerMeta(id)
	if m == nil || m.ID != id || m.Owner != owner || !m.Disponible(s.Ahora()) {
		return ErrNoEncontrado
	}
	e := s.Library(id)
	if e.Favorite == favorite {
		return nil
	}
	e.Favorite = favorite
	return s.writeLibrary(id, e)
}

func (s *Store) DeleteOwned(id, owner string) error {
	if !IDValido(id) || owner == "" {
		return ErrNoEncontrado
	}
	defer s.candados.tomar(id)()
	if m := s.LeerMeta(id); m == nil || m.Owner != owner {
		return ErrNoEncontrado
	}
	return s.BorrarEntrada(id)
}

// A policy edit shares the download and cleanup lock. Optimistic guards
// prevent overwriting a change in another tab or reviving an exhausted link.
type LinkPolicy struct {
	IfExpiresAt    int64
	IfMaxDownloads int
	TTLHours       int // zero leaves the original deadline untouched
	MaxDownloads   int
}

func (s *Store) ChangePolicy(id, owner string, p LinkPolicy) (*Meta, error) {
	if !IDValido(id) || owner == "" {
		return nil, ErrNoEncontrado
	}
	if p.TTLHours < 0 || p.TTLHours > MaxTTLHoras || p.MaxDownloads < 0 || p.MaxDownloads > MaxLimiteBajadas {
		return nil, ErrBusy
	}
	defer s.candados.tomar(id)()
	now := s.Ahora()
	m := s.LeerMeta(id)
	if m == nil || m.ID != id || m.Owner != owner || !m.Disponible(now) {
		return nil, ErrNoEncontrado
	}
	if m.ExpiresAt != p.IfExpiresAt || m.MaxDownloads != p.IfMaxDownloads || p.MaxDownloads > 0 && p.MaxDownloads <= m.DownloadCount {
		return nil, ErrBusy
	}
	s.vueloMu.Lock()
	busy := s.enVuelo(id, now) > 0
	s.vueloMu.Unlock()
	if busy {
		return nil, ErrBusy
	}
	if p.TTLHours > 0 {
		m.ExpiresAt = min(ms(now.Add(time.Duration(p.TTLHours)*time.Hour)), m.UploadedAt+(MaxTTLHoras*time.Hour).Milliseconds())
		if m.ExpiresAt <= ms(now) {
			return nil, ErrBusy
		}
	}
	// A recipient cannot extend a guest's offer. Legacy entries have no
	// trustworthy origin, so they receive the same conservative treatment.
	if s.Library(id).Origin != "sent" && (m.ExpiresAt > p.IfExpiresAt || (p.IfMaxDownloads > 0 && (p.MaxDownloads == 0 || p.MaxDownloads > p.IfMaxDownloads))) {
		return nil, ErrBusy
	}
	m.MaxDownloads = p.MaxDownloads
	if err := s.EscribirMeta(m); err != nil {
		return nil, err
	}
	return m, nil
}

// LibraryFile is a snapshot for an authenticated owner, never an
// authorization source. A download or mutation always re-reads its own
// metadata under the per-file lock.
type LibraryFile struct {
	Meta
	LibraryEntry
}

type libraryIndex struct {
	changed atomic.Uint64
	mu      sync.Mutex
	last    uint64
	loaded  time.Time
	owners  map[string][]LibraryFile
}

// OwnerLibrary amortizes the directory walk across open tabs and accounts.
// A writer can invalidate an in-progress scan without waiting for it. Expiry
// is checked at request time, including on a cache hit.
func (s *Store) OwnerLibrary(owner string) []LibraryFile {
	if owner == "" {
		return nil
	}
	idx := &s.libraryIndex
	idx.mu.Lock()
	defer idx.mu.Unlock()
	revision := idx.changed.Load()
	now := s.Ahora()
	if idx.last != revision || idx.owners == nil || now.Before(idx.loaded) || now.Sub(idx.loaded) >= time.Minute {
		owners := map[string][]LibraryFile{}
		for _, id := range s.ids() {
			m := s.LeerMeta(id)
			if m == nil || m.Owner == "" || m.ID != id {
				continue
			}
			owners[m.Owner] = append(owners[m.Owner], LibraryFile{*m, s.Library(id)})
		}
		idx.last = revision
		idx.owners = owners
		idx.loaded = now
	}
	return append([]LibraryFile(nil), idx.owners[owner]...)
}
