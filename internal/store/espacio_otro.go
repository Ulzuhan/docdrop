//go:build !linux && !darwin

package store

import (
	"math"
	"os"
)

// En otras plataformas se conserva el límite lógico.
func libresVolumen(string) (int64, error) { return math.MaxInt64, nil }
func asignados(f os.FileInfo) int64       { return f.Size() }
