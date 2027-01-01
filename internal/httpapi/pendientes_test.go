package httpapi

import (
	"testing"

	"github.com/Ulzuhan/docdrop/internal/auth"
)

func TestBibliotecaSubidasPrivadas(t *testing.T) {
	b := nuevoBanco(t)
	a := map[string]string{"cookie": b.cuenta(t, "ana")}
	n := map[string]string{"cookie": b.cuenta(t, "nora")}
	guest := map[string]string{auth.CabeceraInvitado: b.enlaceInvitado(t, "emisor")}
	init := func(h map[string]string, name string) string {
		result := b.expectJSON(t, 200, "POST", "/api/upload/init", h, map[string]any{"filename": name, "size": 1024, "encrypted": true})
		return result["uploadId"].(string)
	}
	id := init(a, "privado.bin")
	guestID := init(guest, "privado-invitado")
	body := b.expectJSON(t, 200, "GET", "/api/library", a, nil)
	exclude(t, body, guestID, "privado.bin", "privado-invitado", guest[auth.CabeceraInvitado], "user:")
	rows := body["pendingUploads"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["id"] != id {
		t.Fatal(rows)
	}
	exclude(t, b.expectJSON(t, 200, "GET", "/api/library", n, nil), id, guestID)
	b.expectJSON(t, 404, "DELETE", "/api/upload/"+id, n, nil)
	b.expectJSON(t, 200, "DELETE", "/api/upload/"+id, a, nil)
	body = b.expectJSON(t, 200, "GET", "/api/library", a, nil)
	if len(body["pendingUploads"].([]any)) != 0 || body["storage"].(map[string]any)["partialBytes"] != float64(1024) {
		t.Fatal("cancelación incorrecta")
	}
}

func TestDescartarCondicional(t *testing.T) {
	b := nuevoBanco(t)
	h := map[string]string{"cookie": b.cuenta(t, "ana")}
	result := b.expectJSON(t, 200, "POST", "/api/upload/init", h, map[string]any{"filename": "part.bin", "size": 1024})
	path := "/api/upload/" + result["uploadId"].(string)
	for _, mal := range []string{"-1", "1025", "error"} {
		h["X-DocDrop-Confirmed-Bytes"] = mal
		b.expectJSON(t, 400, "DELETE", path, h, nil)
	}
	h["X-DocDrop-Confirmed-Bytes"] = "42"
	b.expectJSON(t, 409, "DELETE", path, h, nil)
	b.expectJSON(t, 200, "GET", path, h, nil)
	h["X-DocDrop-Confirmed-Bytes"] = "0"
	b.expectJSON(t, 200, "DELETE", path, h, nil)
	b.expectJSON(t, 404, "GET", path, h, nil)
}
