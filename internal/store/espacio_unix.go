//go:build linux || darwin

package store

import (
	"math"
	"os"
	"syscall"
)

func libresVolumen(dir string) (int64, error) {
	var fs syscall.Statfs_t
	if err := syscall.Statfs(dir, &fs); err != nil {
		return 0, err
	}
	if fs.Bsize <= 0 || fs.Bavail <= 0 {
		return 0, nil
	}
	return int64(min(uint64(fs.Bavail), uint64(math.MaxInt64)/uint64(fs.Bsize))) * int64(fs.Bsize), nil
}

func asignados(f os.FileInfo) int64 {
	if v, ok := f.Sys().(*syscall.Stat_t); ok {
		return min(f.Size(), max(0, v.Blocks)*512)
	}
	return 0
}
