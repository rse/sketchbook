/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026-2027 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

/*  the persistent cache of the last seen tiles (the PNG renderings of the pages of the books), in
    the IndexedDB of the browser (if it grants access to it), limited to the most recently used
    ones, so the dashboard and the sidebar show them at once after a reload, while refreshing
    them in the background (where any failure of the cache just means a cache miss)  */
const DB_NAME    = "sketchbook"
const DB_VERSION = 2
const DB_STORE   = "tiles"
const MAX_TILES  = 100

/*  a cached tile: the modification time of its book (if known) and its rendering  */
export interface Tile {
    stamp: number | null
    png:   Blob
}

/*  a stored tile, holding its rendering as plain bytes, as WebKit discards the data behind
    a Blob read from the IndexedDB once its record is rewritten (NotFoundError on reading)  */
interface Stored {
    key:   string
    stamp: number | null
    data:  ArrayBuffer
    used:  number
}

/*  the key of the tile of a page  */
export const tileKey = (shelf: string, book: string, page: number): string =>
    `${shelf}/${book}/${page}`

/*  wait for an IndexedDB request  */
const request = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    req.onsuccess = () => { resolve(req.result) }
    req.onerror   = () => { reject(req.error ?? new Error("IndexedDB request failed")) }
})

/*  open the database once (or else fall back to no cache at all)  */
let database: Promise<IDBDatabase | null> | null = null
const open = (): Promise<IDBDatabase | null> => {
    database ??= new Promise((resolve) => {
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION)
            req.onupgradeneeded = () => {
                /*  drop the tiles of former versions (holding their renderings as Blobs)  */
                if (req.result.objectStoreNames.contains(DB_STORE))
                    req.result.deleteObjectStore(DB_STORE)
                req.result.createObjectStore(DB_STORE, { keyPath: "key" }).createIndex("used", "used")
            }
            req.onsuccess = () => {
                /*  release the database on its upgrade by another tab, which it would block otherwise  */
                req.result.onversionchange = () => { req.result.close() }
                resolve(req.result)
            }
            req.onerror   = () => { resolve(null) }
            req.onblocked = () => { resolve(null) }
        }
        catch {
            resolve(null)
        }
    })
    return database
}

/*  determine whether two renderings are identical  */
export const samePng = async (a: Blob, b: Blob): Promise<boolean> => {
    if (a.size !== b.size)
        return false
    const [ x, y ] = await Promise.all([ a.arrayBuffer(), b.arrayBuffer() ])
    const u = new Uint8Array(x)
    const v = new Uint8Array(y)
    for (let i = 0; i < u.length; i++)
        if (u[i] !== v[i])
            return false
    return true
}

/*  fetch a cached tile, marking it as used  */
export const cachedTile = async (key: string): Promise<Tile | null> => {
    const db = await open()
    if (db === null)
        return null
    try {
        const store = db.transaction(DB_STORE, "readwrite").objectStore(DB_STORE)
        const rec   = await request(store.get(key) as IDBRequest<Stored | undefined>)
        if (rec === undefined || !(rec.data instanceof ArrayBuffer))
            return null
        rec.used = Date.now()
        store.put(rec)
        return { stamp: rec.stamp, png: new Blob([ rec.data ], { type: "image/png" }) }
    }
    catch {
        return null
    }
}

/*  store a tile, evicting the least recently used ones beyond the limit  */
export const cacheTile = async (key: string, png: Blob, stamp: number | null = null): Promise<void> => {
    const db = await open()
    if (db === null)
        return
    try {
        const data  = await png.arrayBuffer()
        const store = db.transaction(DB_STORE, "readwrite").objectStore(DB_STORE)
        await request(store.put({ key, stamp, data, used: Date.now() } satisfies Stored))
        let excess = await request(store.count()) - MAX_TILES
        if (excess <= 0)
            return
        const cursors = store.index("used").openCursor()
        await new Promise<void>((resolve, reject) => {
            cursors.onsuccess = () => {
                const cursor = cursors.result
                if (cursor === null || excess-- <= 0)
                    resolve()
                else {
                    cursor.delete()
                    cursor.continue()
                }
            }
            cursors.onerror = () => { reject(cursors.error ?? new Error("IndexedDB cursor failed")) }
        })
    }
    catch {
        /*  ignore a failed caching  */
    }
}

