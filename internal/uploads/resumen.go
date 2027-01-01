package uploads

import (
	"os"
	"sort"
)

// Pendiente omite credenciales y contiene solo los datos para retomar una
// transferencia de la propia cuenta. El nombre cifrado solo lo conoce el cliente.
type Pendiente struct {
	ID         string `json:"id"`
	Nombre     string `json:"name,omitempty"`
	Tamano     int64  `json:"size"`
	Confirmado int64  `json:"confirmedBytes"`
	Caduca     int64  `json:"sessionExpiresAt"`
	Horas      int    `json:"ttlHours"`
	Limite     int    `json:"maxDownloads"`
	Cifrada    bool   `json:"encrypted"`
	EnCurso    bool   `json:"active"`
}

func (g *Gestor) ResumenDe(ids []string, owner string) []Pendiente {
	out := make([]Pendiente, 0)
	if len(owner) <= 5 || owner[:5] != "user:" {
		return out
	}
	for _, id := range ids {
		ses := g.Leer(id)
		if ses == nil || ses.ID != id || ses.Owner != owner || ses.Size <= 0 || ses.ChunkSize <= 0 || ses.TotalParts <= 0 {
			continue
		}
		if !g.SinFicha(id) {
			continue
		}
		p := Pendiente{ID: id, Tamano: ses.Size, Caduca: ses.SessionExpiresAt, Horas: ses.TTLHours, Limite: ses.MaxDownloads, Cifrada: ses.Encrypted}
		if !p.Cifrada {
			p.Nombre = ses.OriginalName
		}
		var err error
		p.Confirmado, err = g.confirmados(ses)
		if err != nil {
			continue
		}
		g.mu.Lock()
		p.EnCurso = g.bloqueos[id] != nil
		g.mu.Unlock()
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Caduca < out[j].Caduca })
	return out
}

func (g *Gestor) confirmados(ses *Sesion) (int64, error) {
	indices, err := g.partesRecibidas(ses.ID)
	if err != nil {
		return 0, err
	}
	var n int64
	for _, i := range indices {
		if i < ses.TotalParts {
			n += TamanoParte(ses, i)
		}
	}
	return n, nil
}

// Si la ficha ya existe (incluso si está dañada) la sesión residual
// no da derecho a sobrescribir ni borrar el archivo publicado.
func (g *Gestor) SinFicha(id string) bool {
	path, err := g.s.RutaMeta(id)
	if err != nil {
		return false
	}
	_, err = os.Lstat(path)
	return os.IsNotExist(err)
}
