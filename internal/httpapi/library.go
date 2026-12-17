package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"

	"github.com/Ulzuhan/docdrop/internal/store"
)

// A separate response shape keeps /api/files backwards compatible. History
// derives exclusively from entries already retained by the storage lifecycle.
type libraryFile = store.LibraryFile

func (s *Server) library(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	user := s.usuarioActual(r)
	if user == nil {
		errorJSON(w, 401, "Unauthorized")
		return
	}
	owner := "user:" + user.ID
	now := s.almacen.Ahora()
	active, history := []libraryFile{}, []libraryFile{}
	for _, entry := range s.almacen.OwnerLibrary(owner) {
		m := &entry.Meta
		if m.EsLapida() && now.UnixMilli()-m.BurnedAt > store.VidaLapida.Milliseconds() {
			continue
		}
		m.Owner = ""
		if m.Disponible(now) {
			active = append(active, entry)
		} else {
			entry.BurnedReason = m.Motivo(now)
			history = append(history, entry)
		}
	}
	sort.SliceStable(active, func(i, j int) bool { return active[i].UploadedAt > active[j].UploadedAt })
	sort.SliceStable(history, func(i, j int) bool { return history[i].BurnedAt > history[j].BurnedAt })
	// The clock is transmitted separately. Unchanged private snapshots
	// do not cross the network or get re-parsed by the browser every poll.
	payload, err := json.Marshal(map[string]any{"files": active, "history": history, "storage": map[string]any{
		"usedBytes": s.almacen.Usado(), "totalBytes": s.almacen.MaxTotal(), "reservedBytes": s.almacen.Reservados(), "maxFileBytes": s.almacen.MaxFichero(),
	}})
	if err != nil {
		errorJSON(w, 500, "Could not load library")
		return
	}
	digest := sha256.Sum256(payload)
	etag := "\"" + hex.EncodeToString(digest[:]) + "\""
	w.Header().Set("Vary", "Cookie")
	w.Header().Set("ETag", etag)
	w.Header().Set("X-DocDrop-Now", strconv.FormatInt(now.UnixMilli(), 10))
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(200)
	_, _ = w.Write(payload)
}

func (s *Server) favorite(w http.ResponseWriter, r *http.Request) {
	user := s.usuarioActual(r)
	if user == nil {
		errorJSON(w, 401, "Unauthorized")
		return
	}
	if !s.mutacionDelMismoOrigen(r) {
		errorJSON(w, 403, "Cross-origin request refused")
		return
	}
	value, ok := cuerpoJSON(r)["favorite"].(bool)
	if !ok {
		errorJSON(w, 400, "Favorite must be a boolean")
		return
	}
	err := s.almacen.Favorite(r.PathValue("id"), "user:"+user.ID, value)
	if errors.Is(err, store.ErrNoEncontrado) {
		errorJSON(w, 404, "File not found")
		return
	}
	if err != nil {
		errorJSON(w, 500, "Could not update file")
		return
	}
	escribirJSON(w, 200, map[string]bool{"favorite": value})
}

func (s *Server) policy(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	user := s.usuarioActual(r)
	if user == nil {
		errorJSON(w, 401, "Unauthorized")
		return
	}
	if !s.mutacionDelMismoOrigen(r) {
		errorJSON(w, 403, "Cross-origin request refused")
		return
	}
	body := cuerpoJSON(r)
	number := func(name string, max int64) (int64, bool) {
		n, ok := body[name].(float64)
		return int64(n), ok && n >= 0 && n <= float64(max) && n == float64(int64(n))
	}
	ttl, a := number("ttlHours", store.MaxTTLHoras)
	limit, b := number("maxDownloads", store.MaxLimiteBajadas)
	until, c := number("ifExpiresAt", 1<<53-1)
	old, d := number("ifMaxDownloads", store.MaxLimiteBajadas)
	if !a || !b || !c || !d {
		errorJSON(w, 400, "Invalid policy")
		return
	}
	m, err := s.almacen.ChangePolicy(r.PathValue("id"), "user:"+user.ID, store.LinkPolicy{TTLHours: int(ttl), MaxDownloads: int(limit), IfExpiresAt: until, IfMaxDownloads: int(old)})
	switch {
	case errors.Is(err, store.ErrNoEncontrado):
		errorJSON(w, 404, "File not found")
	case errors.Is(err, store.ErrBusy):
		errorJSON(w, 409, "Link is busy or has changed")
	case err != nil:
		errorJSON(w, 500, "Could not update link")
	default:
		escribirJSON(w, 200, map[string]any{"expiresAt": m.ExpiresAt, "maxDownloads": m.MaxDownloads, "downloadCount": m.DownloadCount})
	}
}
