import os as _os
import stat as _stat
import sys as _sys

from __RUNTIME__ import _JsBigInt, _JsObject


def _path(path):
    """The bytes Node hands to the system. A failure is an OSError: the compiled `catch` takes no ValueError."""
    if "\0" in path:
        raise OSError(22, "null byte")
    return path.encode("utf-16", "surrogatepass").decode("utf-16", "replace").encode("utf-8")


def _name(name):
    return name.decode("utf-8", "replace")


class BigIntStats(_JsObject):
    _js_name = "BigIntStats"
    _js_own = frozenset({"dev", "ino", "size", "mtimeNs", "ctimeNs", "isDirectory", "isFile", "isSymbolicLink"})
    _js_own_methods = frozenset({"isDirectory", "isFile", "isSymbolicLink"})

    def __init__(self, st, *_):
        self.__dict__.update(
            _js_st=st, dev=_JsBigInt(st.st_dev), ino=_JsBigInt(st.st_ino),
            size=_JsBigInt(st.st_size), mtimeNs=_JsBigInt(st.st_mtime_ns), ctimeNs=_JsBigInt(st.st_ctime_ns),
        )

    def isDirectory(self, *_):
        return _stat.S_ISDIR(self._js_st.st_mode)

    def isFile(self, *_):
        return _stat.S_ISREG(self._js_st.st_mode)

    def isSymbolicLink(self, *_):
        return _stat.S_ISLNK(self._js_st.st_mode)


FS_CONSTANTS = {"O_RDONLY": _os.O_RDONLY, "O_NOFOLLOW": _os.O_NOFOLLOW, "O_NONBLOCK": _os.O_NONBLOCK, "R_OK": _os.R_OK}


def access_sync(path, mode):
    if not _os.access(_path(path), mode):
        raise PermissionError(13, "EACCES")


def close_sync(fd):
    _os.close(fd)


def fstat_sync(fd, *_):
    return BigIntStats(_os.fstat(fd))


def lstat_sync(path, *_):
    return BigIntStats(_os.lstat(_path(path)))


def open_sync(path, flags):
    return _os.open(_path(path), flags)


def readdir_sync(path):
    return [_name(name) for name in _os.listdir(_path(path))]


def readlink_sync(path):
    return _name(_os.readlink(_path(path)))


def read_sync(fd, buffer, offset, length, position):
    data = _os.read(fd, length)
    buffer[offset:offset + len(data)] = data
    return len(data)


def realpath_sync(path):
    """Dots go before links, and a path without a link comes back as it was given: both as in Node."""
    plain = _os.path.abspath(path)
    if plain.startswith("//"):
        plain = plain[1:]
    asked = _path(plain)
    real = _os.path.realpath(asked, strict=True)
    return plain if real == asked else _name(real)


def buffer_alloc(size):
    return bytearray(size)


def process_platform():
    return _sys.platform
