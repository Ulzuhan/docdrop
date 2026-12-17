package httpapi

import (
	"errors"
	"net/http"
	"time"

	"github.com/Ulzuhan/docdrop/internal/store"
)

type managedBundle struct {
	Key     string   `json:"key"`
	Created int64    `json:"createdAt"`
	Expires int64    `json:"expiresAt"`
	IDs     []string `json:"ids"`
}

func managed(b store.Bundle) managedBundle {
	out := managedBundle{Key: b.Key, Created: b.Created, Expires: b.Expires}
	for _, m := range b.Files {
		out.IDs = append(out.IDs, m.ID)
	}
	return out
}

func (s *Server) manageBundles(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	user := s.usuarioActual(r)
	if user == nil {
		errorJSON(w, 401, "Unauthorized")
		return
	}
	owner := "user:" + user.ID
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		sets := []managedBundle{}
		for _, b := range s.almacen.Bundles(owner) {
			sets = append(sets, managed(b))
		}
		escribirJSON(w, 200, map[string]any{"bundles": sets})
		return
	}
	if !s.mutacionDelMismoOrigen(r) {
		errorJSON(w, 403, "Cross-origin request refused")
		return
	}
	if r.Method == http.MethodDelete {
		if err := s.almacen.RevokeBundle(owner, r.PathValue("key")); err != nil {
			if errors.Is(err, store.ErrNoEncontrado) {
				errorJSON(w, 404, "Link not found")
			} else {
				errorJSON(w, 500, "Could not revoke link")
			}
			return
		}
		escribirJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	if res := s.limites.Permitir("new-bundle:"+user.ID, 60, time.Hour); !res.Permitido {
		demasiadas(w, res)
		return
	}
	body := cuerpoJSON(r)
	values, ok := body["ids"].([]any)
	if !ok || len(values) < 2 || len(values) > store.MaxBundleItems {
		errorJSON(w, 400, "Select 2-32 files")
		return
	}
	ids := make([]string, 0, len(values))
	for _, v := range values {
		id, ok := v.(string)
		if !ok || !store.IDValido(id) {
			errorJSON(w, 400, "Invalid file")
			return
		}
		ids = append(ids, id)
	}
	ttl, ok := body["ttlHours"].(float64)
	if !ok || ttl < 1 || ttl > store.MaxTTLHoras || ttl != float64(int(ttl)) {
		errorJSON(w, 400, "Invalid expiry")
		return
	}
	b, err := s.almacen.NewBundle(owner, ids, int(ttl))
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNoEncontrado):
			errorJSON(w, 404, "File not found")
		case errors.Is(err, store.ErrBusy):
			errorJSON(w, 409, "Too many links")
		default:
			errorJSON(w, 500, "Could not create link")
		}
		return
	}
	escribirJSON(w, 201, managed(*b))
}

// The manifest must never include canonical ids, uploader labels, owner
// names or keys. Preserve the positions of unavailable items for fragments.
func (s *Server) publicBundle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if res := s.limites.Permitir("bundle:"+IPCliente(r), 60, time.Minute); !res.Permitido {
		demasiadas(w, res)
		return
	}
	b := s.almacen.PublicBundle(r.PathValue("key"))
	if b == nil {
		errorJSON(w, 404, "Link not found")
		return
	}
	now := s.almacen.Ahora()
	files := make([]any, len(b.Files))
	for i, f := range b.Files {
		m := s.almacen.LeerMeta(f.ID)
		if m == nil || m.ID != f.ID || m.Owner != b.Owner || !m.Disponible(now) {
			continue
		}
		files[i] = s.publicInfo(m, b.Alias(i), b.Expires)
	}
	escribirJSON(w, 200, map[string]any{"expiresAt": b.Expires, "files": files})
}

func (s *Server) bundlePage(w http.ResponseWriter, r *http.Request) {
	s.documento(w, r, datos{Pagina: "bundle", FicheroID: r.PathValue("key"), NoIndex: true})
}
