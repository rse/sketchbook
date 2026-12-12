/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs         from "node:fs"
import * as os         from "node:os"
import * as path       from "node:path"
import * as net        from "node:net"
import * as http       from "node:http"
import * as crypto     from "node:crypto"

import * as acmeClient from "acme-client"

/*  the directory caching the ACME account key and the certificates  */
const CACHE_DIR = path.join(os.homedir(), ".sketchbook", "acme")

/*  a Let's Encrypt certificate chain and its key (PEM), with its expiry
    and its renewal time (after 2/3 of its lifetime)  */
export interface Certificate {
    cert:    string
    key:     string
    expires: Date
    renewAt: Date
}

/*  the non-public IP address ranges: wildcard, loopback, private, shared, link-local, multicast, and reserved  */
const nonPublic = new net.BlockList()
for (const subnet of [
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.168.0.0/16", "224.0.0.0/4", "240.0.0.0/4", "::/128", "::1/128", "fc00::/7", "fe80::/10", "ff00::/8"
]) {
    const [ network, prefix ] = subnet.split("/")
    nonPublic.addSubnet(network, Number(prefix), network.includes(":") ? "ipv6" : "ipv4")
}

/*  determine the expiry and renewal time of a certificate  */
const certificateOf = (cert: string, key: string): Certificate => {
    const x509    = new crypto.X509Certificate(cert)
    const from    = x509.validFromDate.getTime()
    const expires = x509.validToDate
    return { cert, key, expires, renewAt: new Date(from + (expires.getTime() - from) * 2 / 3) }
}

/*  obtain a Let's Encrypt certificate for a public IP address and optional DNS names,
    reusing the cached certificate for the same names until its renewal time  */
export const acme = async (addr: string, domains: string[]): Promise<Certificate> => {
    const family = net.isIP(addr)
    if (family === 0 || nonPublic.check(addr, family === 6 ? "ipv6" : "ipv4"))
        throw new Error(`Let's Encrypt requires a public IP address (instead of "${addr}")`)

    /*  reuse the cached certificate  */
    const names     = [ addr, ...domains ]
    const cacheFile = path.join(CACHE_DIR, `${addr.replaceAll(":", "_")}.json`)
    fs.mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 })
    if (fs.existsSync(cacheFile)) {
        try {
            const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as { names: string[], cert: string, key: string }
            const certificate = certificateOf(cached.cert, cached.key)
            if (cached.names.join(",") === names.join(",") && Date.now() < certificate.renewAt.getTime())
                return certificate
        }
        catch (_err: unknown) {
            /*  ignore a corrupt cache file, as it is replaced by a freshly issued certificate  */
        }
    }

    /*  register (or re-use) the ACME account of the cached account key  */
    const accountFile = path.join(CACHE_DIR, "account.pem")
    if (!fs.existsSync(accountFile))
        fs.writeFileSync(accountFile, await acmeClient.crypto.createPrivateEcdsaKey(), { mode: 0o600 })
    const client = new acmeClient.Client({
        directoryUrl: acmeClient.directory.letsencrypt.production,
        accountKey:   fs.readFileSync(accountFile)
    })
    await client.createAccount({ termsOfServiceAgreed: true })

    /*  order a certificate with the "shortlived" profile,
        as Let's Encrypt issues IP address certificates only with it  */
    const request = {
        identifiers: names.map((value) => ({ type: net.isIP(value) !== 0 ? "ip" : "dns", value })),
        profile:     "shortlived"
    }
    const order = await client.createOrder(request)

    /*  answer the HTTP-01 challenges through a temporary listener on port 80 of the address  */
    const keyAuthorizations = new Map<string, string>()
    const responder = http.createServer((req, res) => {
        const token = /^\/\.well-known\/acme-challenge\/([^/?]+)$/.exec(req.url ?? "")?.[1]
        const keyAuthorization = token !== undefined ? keyAuthorizations.get(token) : undefined
        if (keyAuthorization === undefined)
            res.writeHead(404).end()
        else
            res.writeHead(200, { "Content-Type": "text/plain" }).end(keyAuthorization)
    })
    await new Promise<void>((resolve, reject) => {
        responder.once("error", (err: Error) => {
            reject(new Error(`failed to listen on ${addr}:80 for the ACME HTTP-01 challenge`, { cause: err }))
        })
        responder.listen(80, addr, resolve)
    })
    try {
        for (const authz of await client.getAuthorizations(order)) {
            if (authz.status === "valid")
                continue
            const challenge = authz.challenges.find((candidate) => candidate.type === "http-01")
            if (challenge === undefined)
                throw new Error(`no ACME HTTP-01 challenge offered for "${authz.identifier.value}"`)
            keyAuthorizations.set(challenge.token, await client.getChallengeKeyAuthorization(challenge))
            await client.completeChallenge(challenge)
            await client.waitForValidStatus(challenge)
        }
    }
    finally {
        responder.closeAllConnections()
        responder.close()
    }

    /*  finalize the order with a fresh certificate key, download and cache the certificate chain  */
    const key  = await acmeClient.crypto.createPrivateEcdsaKey()
    const csr  = (await acmeClient.crypto.createCsr({ altNames: names }, key))[1]
    const cert = await client.getCertificate(await client.finalizeOrder(order, csr))
    fs.writeFileSync(cacheFile, JSON.stringify({ names, cert, key: key.toString() }), { mode: 0o600 })
    return certificateOf(cert, key.toString())
}

