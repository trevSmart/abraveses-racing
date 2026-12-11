"""Utilitats de malla compartides pels scripts de mapgen."""

from __future__ import annotations

import numpy as np

# Per a cada aresta k del triangle (v0, v1, v2): l'aresta k va de v[k] a v[(k + 1) % 3].
_EDGES = np.array([[0, 1], [1, 2], [2, 0]])


def subdivide_conforming(verts: np.ndarray, faces: np.ndarray, max_edge: float, max_iter: int = 32):
    """Parteix les arestes més llargues que `max_edge` pel mig fins que no en queda cap.

    A diferència de `trimesh.remesh.subdivide_to_size`, el vèrtex del mig també el fa servir el
    triangle del costat: no queden vèrtexs en T. Si en quedessin, en posar cada vèrtex a l'alçada del
    terreny, el del mig no cauria sobre l'aresta del veí i s'hi obriria una escletxa (les línies
    clares que travessaven l'asfalt). Conserva el sentit de gir de les cares."""
    verts = np.asarray(verts, dtype=float)
    faces = np.asarray(faces, dtype=np.int64)
    for _ in range(max_iter):
        if len(faces) == 0:
            break
        a = faces[:, _EDGES[:, 0]]
        b = faces[:, _EDGES[:, 1]]
        long = np.linalg.norm(verts[a] - verts[b], axis=2) > max_edge
        if not long.any():
            break
        pairs = np.sort(np.stack([a, b], axis=2)[long], axis=1)
        uniq, inv = np.unique(pairs, axis=0, return_inverse=True)
        mids = np.full(faces.shape, -1, dtype=np.int64)
        mids[long] = len(verts) + inv.reshape(-1)
        verts = np.concatenate([verts, (verts[uniq[:, 0]] + verts[uniq[:, 1]]) / 2.0])

        rows = np.arange(len(faces))
        count = long.sum(axis=1)
        out = [faces[count == 0]]

        # Una aresta partida: es gira perquè sigui la 0 i el triangle es parteix en dos.
        i = rows[count == 1]
        k = np.argmax(long[i], axis=1)
        v = faces[i[:, None], (k[:, None] + np.arange(3)) % 3]
        m = mids[i, k]
        out += [np.column_stack([v[:, 0], m, v[:, 2]]), np.column_stack([m, v[:, 1], v[:, 2]])]

        # Dues arestes partides: es gira perquè la sencera sigui la 2; un triangle i un quadrilàter.
        i = rows[count == 2]
        k = (np.argmin(long[i], axis=1) + 1) % 3
        v = faces[i[:, None], (k[:, None] + np.arange(3)) % 3]
        m0, m1 = mids[i, k], mids[i, (k + 1) % 3]
        out += [
            np.column_stack([m0, v[:, 1], m1]),
            np.column_stack([v[:, 0], m0, m1]),
            np.column_stack([v[:, 0], m1, v[:, 2]]),
        ]

        # Les tres: quatre triangles.
        i = rows[count == 3]
        v, m = faces[i], mids[i]
        out += [
            np.column_stack([v[:, 0], m[:, 0], m[:, 2]]),
            np.column_stack([m[:, 0], v[:, 1], m[:, 1]]),
            np.column_stack([m[:, 2], m[:, 1], v[:, 2]]),
            np.column_stack([m[:, 0], m[:, 1], m[:, 2]]),
        ]
        faces = np.concatenate(out)
    return verts, faces
