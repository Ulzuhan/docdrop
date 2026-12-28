//go:build !linux && !darwin

package drain

import "os"

func preparar(dir, path string) (func(), error) {
	if err := os.Mkdir(dir, 0700); err != nil {
		return nil, err
	}
	return func() { _ = os.Remove(dir) }, nil
}
func marcar(dir, path string) error { return nil }
