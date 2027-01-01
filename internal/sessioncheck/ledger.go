package sessioncheck

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
	"unicode/utf8"
)

// Ledger uses the existing revocaciones.json format and its one-writer
// invariant. Never overwrite unreadable state. A successful close must
// survive a restart even when the provider is unavailable.
type Ledger struct {
	mu       sync.Mutex
	Path     string
	Now      func() time.Time
	Lifetime time.Duration
	info     os.FileInfo
	marks    map[string]int64
	seen     bool
}

func (l *Ledger) load() error {
	fi, err := os.Lstat(l.Path)
	if os.IsNotExist(err) && !l.seen {
		if dir, e := os.Stat(filepath.Dir(l.Path)); e != nil || !dir.IsDir() {
			return ErrUnavailable
		}
		return nil
	}
	if err != nil {
		return ErrUnavailable
	}
	l.seen = true
	if !fi.Mode().IsRegular() {
		return ErrUnavailable
	}
	if p := l.info; p != nil && os.SameFile(p, fi) && p.Size() == fi.Size() && p.ModTime() == fi.ModTime() && fi.Mode() == p.Mode() {
		return nil
	}
	l.info = nil
	f, err := os.Open(l.Path)
	if err != nil {
		return ErrUnavailable
	}
	defer f.Close()
	if actual, e := f.Stat(); e != nil || !os.SameFile(actual, fi) {
		return ErrUnavailable
	}
	b, err := io.ReadAll(f)
	if err != nil || !utf8.Valid(b) {
		return ErrUnavailable
	}
	d := json.NewDecoder(bytes.NewReader(b))
	if t, err := d.Token(); err != nil || t != json.Delim('{') {
		return ErrUnavailable
	}
	marks := map[string]int64{}
	for d.More() {
		t, err := d.Token()
		key, ok := t.(string)
		var stamp int64
		if err != nil || !ok || key == "" || marks[key] != 0 || d.Decode(&stamp) != nil || stamp <= 0 {
			return ErrUnavailable
		}
		marks[key] = stamp
	}
	if t, e := d.Token(); e != nil || t != json.Delim('}') {
		return ErrUnavailable
	}
	if _, e := d.Token(); e != io.EOF {
		return ErrUnavailable
	}
	l.info, l.marks = fi, marks
	return nil
}

func (l *Ledger) Revoked(key string, issued int64) (bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := l.load(); err != nil {
		return false, err
	}
	stamp, ok := l.marks[key]
	return ok && issued <= stamp && stamp >= l.Now().Add(-l.Lifetime).UnixMilli(), nil
}

func (l *Ledger) Revoke(key string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if key == "" || !utf8.ValidString(key) {
		return ErrUnavailable
	}
	if err := l.load(); err != nil {
		return err
	}
	now := l.Now()
	marks := map[string]int64{}
	limit := now.Add(-l.Lifetime).UnixMilli()
	for k, v := range l.marks {
		if v >= limit {
			marks[k] = v
		}
	}
	marks[key] = max(marks[key], now.UnixMilli())
	b, err := json.Marshal(marks)
	if err != nil {
		return err
	}
	dir := filepath.Dir(l.Path)
	f, err := os.CreateTemp(dir, ".revocaciones-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(f.Name(), l.Path); err != nil {
		return err
	}
	l.seen = true
	l.info = nil
	folder, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer folder.Close()
	return folder.Sync()
}
