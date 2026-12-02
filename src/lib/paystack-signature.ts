import { createHmac, timingSafeEqual } from "node:crypto"

// Paystack signs every webhook: x-paystack-signature is the HMAC-SHA512 of the raw body,
// keyed with the secret key, in hex. Compared in constant time.
export function validPaystackSignature(rawBody: string, signature: string | null, secret: string | null) {
  if (!secret || !signature || !/^[0-9a-f]{128}$/i.test(signature)) return false
  const want = createHmac("sha512", secret).update(rawBody, "utf8").digest()
  const got = Buffer.from(signature, "hex")
  return got.length === want.length && timingSafeEqual(got, want)
}
