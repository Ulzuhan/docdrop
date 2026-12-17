package store

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"time"
)

// Only references live in this directory. A child has its own independent
// capability. Sharing a child URL grants no access to siblings or to the
// original file URL, and revoking the set revokes those child URLs too.
const MaxBundleItems = 32
const maxBundlesPerAccount = 100

var ErrBusy = errors.New("link changed or busy")
var bundlePart = regexp.MustCompile("^[a-f0-9]{32}$")
var bundleKey = regexp.MustCompile("^[a-f0-9]{64}$")

type BundleItem struct {
	ID     string `json:"file"`
	Secret string `json:"secret"`
}
type Bundle struct {
	Key     string       `json:"key"`
	Owner   string       `json:"owner"`
	Created int64        `json:"createdAt"`
	Expires int64        `json:"expiresAt"`
	Files   []BundleItem `json:"files"`
}

func (b *Bundle) Alias(i int) string { return "x" + b.Key[:32] + b.Files[i].Secret }

func randomSecret() (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf[:]), nil
}

func (s *Store) bundlePath(prefix string) string {
	return filepath.Join(s.dir, "bundles", prefix+".json")
}

func (s *Store) readBundle(prefix string) (*Bundle, error) {
	if !bundlePart.MatchString(prefix) {
		return nil, ErrNoEncontrado
	}
	buf, err := os.ReadFile(s.bundlePath(prefix))
	if err != nil {
		return nil, err
	}
	var b Bundle
	if json.Unmarshal(buf, &b) != nil || !bundleKey.MatchString(b.Key) || b.Key[:32] != prefix || b.Owner == "" || len(b.Files) < 2 || len(b.Files) > MaxBundleItems {
		return nil, ErrNoEncontrado
	}
	for _, f := range b.Files {
		if !IDValido(f.ID) || !bundlePart.MatchString(f.Secret) {
			return nil, ErrNoEncontrado
		}
	}
	return &b, nil
}

func equalKey(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

func (s *Store) PublicBundle(key string) *Bundle {
	if !bundleKey.MatchString(key) {
		return nil
	}
	b, err := s.readBundle(key[:32])
	if err != nil || !equalKey(b.Key, key) || b.Expires <= ms(s.Ahora()) {
		return nil
	}
	return b
}

// A real id keeps its old path and costs no extra I/O. Never forward a
// malformed alias to a filesystem helper. The returned deadline bounds the
// recipient view even when its individual file lives longer.
func (s *Store) ResolveLink(id string) (string, int64) {
	if IDValido(id) {
		return id, 0
	}
	if len(id) != 65 || id[0] != 'x' {
		return "", 0
	}
	b, err := s.readBundle(id[1:33])
	if err != nil || b.Expires <= ms(s.Ahora()) {
		return "", 0
	}
	for _, entry := range b.Files {
		if !equalKey(entry.Secret, id[33:]) {
			continue
		}
		m := s.LeerMeta(entry.ID)
		if m != nil && m.ID == entry.ID && m.Owner == b.Owner {
			return entry.ID, b.Expires
		}
	}
	return "", 0
}

func (s *Store) Bundles(owner string) []Bundle {
	all := []Bundle{}
	entries, _ := os.ReadDir(filepath.Join(s.dir, "bundles"))
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || len(name) != 37 || name[32:] != ".json" {
			continue
		}
		b, err := s.readBundle(name[:32])
		if err != nil || b.Owner != owner || owner == "" || b.Expires <= ms(s.Ahora()) {
			continue
		}
		all = append(all, *b)
	}
	sort.Slice(all, func(i, j int) bool { return all[i].Created > all[j].Created })
	return all
}

func (s *Store) NewBundle(owner string, ids []string, hours int) (*Bundle, error) {
	if err := s.abierto(); err != nil {
		return nil, err
	}
	if len(ids) < 2 || len(ids) > MaxBundleItems || owner == "" || hours < 1 || hours > MaxTTLHoras {
		return nil, ErrNoEncontrado
	}
	defer s.candados.tomar("bundles")()
	if len(s.Bundles(owner)) >= maxBundlesPerAccount {
		return nil, ErrBusy
	}
	now := s.Ahora()
	b := &Bundle{Owner: owner, Created: ms(now)}
	latest := int64(0)
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] || !IDValido(id) {
			return nil, ErrNoEncontrado
		}
		seen[id] = true
		m := s.LeerMeta(id)
		if m == nil || m.ID != id || m.Owner != owner || !m.Disponible(now) {
			return nil, ErrNoEncontrado
		}
		secret, err := randomSecret()
		if err != nil {
			return nil, err
		}
		b.Files = append(b.Files, BundleItem{ID: id, Secret: secret})
		latest = max(latest, m.ExpiresAt)
	}
	b.Expires = min(latest, ms(now.Add(time.Duration(hours)*time.Hour)))
	prefix, err := randomSecret()
	if err != nil {
		return nil, err
	}
	key, err := randomSecret()
	if err != nil {
		return nil, err
	}
	b.Key = prefix + key
	path := s.bundlePath(prefix)
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	payload, err := json.Marshal(b)
	if err != nil {
		return nil, err
	}
	if err = os.WriteFile(path+".tmp", payload, 0600); err != nil {
		return nil, err
	}
	if err = os.Rename(path+".tmp", path); err != nil {
		os.Remove(path + ".tmp")
		return nil, err
	}
	return b, nil
}

func (s *Store) RevokeBundle(owner, key string) error {
	if err := s.abierto(); err != nil {
		return err
	}
	defer s.candados.tomar("bundles")()
	b := s.PublicBundle(key)
	if b == nil || b.Owner != owner {
		return ErrNoEncontrado
	}
	return os.Remove(s.bundlePath(key[:32]))
}

func (s *Store) PruneBundles() {
	defer s.candados.tomar("bundles")()
	if s.abierto() != nil {
		return
	}
	dir := filepath.Join(s.dir, "bundles")
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || len(name) != 37 || name[32:] != ".json" {
			continue
		}
		if b, err := s.readBundle(name[:32]); err == nil && b.Expires <= ms(s.Ahora()) {
			os.Remove(s.bundlePath(b.Key[:32]))
		}
	}
}
