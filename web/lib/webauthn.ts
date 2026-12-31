// WebAuthn JSON uses base64url strings. The browser ceremony uses ArrayBuffers.
// These helpers bridge the two for passkey sign-in and registration.

type Binary = ArrayBuffer | ArrayBufferView;

export function toBase64Url(value: Binary): string {
  const bytes = value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const normal = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normal + '='.repeat((4 - (normal.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

type JsonObject = Record<string, unknown>;

function credentialDescriptors(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => {
    const descriptor = item as JsonObject;
    return { ...descriptor, id: fromBase64Url(String(descriptor.id ?? '')) };
  });
}

export function prepareCreationOptions(options: JsonObject): PublicKeyCredentialCreationOptions {
  const user = options.user as JsonObject;
  return {
    ...options,
    challenge: fromBase64Url(String(options.challenge ?? '')),
    user: { ...user, id: fromBase64Url(String(user?.id ?? '')) },
    excludeCredentials: credentialDescriptors(options.excludeCredentials)
  } as unknown as PublicKeyCredentialCreationOptions;
}

export function prepareRequestOptions(options: JsonObject): PublicKeyCredentialRequestOptions {
  return {
    ...options,
    challenge: fromBase64Url(String(options.challenge ?? '')),
    allowCredentials: credentialDescriptors(options.allowCredentials)
  } as unknown as PublicKeyCredentialRequestOptions;
}

export function registrationCredential(credential: PublicKeyCredential): JsonObject {
  const response = credential.response as AuthenticatorAttestationResponse;
  const result: JsonObject = {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      attestationObject: toBase64Url(response.attestationObject)
    },
    clientExtensionResults: credential.getClientExtensionResults?.() ?? {}
  };
  if (credential.authenticatorAttachment) result.authenticatorAttachment = credential.authenticatorAttachment;
  if (typeof response.getTransports === 'function') {
    (result.response as JsonObject).transports = response.getTransports();
  }
  return result;
}

export function authenticationCredential(credential: PublicKeyCredential): JsonObject {
  const response = credential.response as AuthenticatorAssertionResponse;
  const result: JsonObject = {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      authenticatorData: toBase64Url(response.authenticatorData),
      signature: toBase64Url(response.signature),
      userHandle: response.userHandle ? toBase64Url(response.userHandle) : undefined
    },
    clientExtensionResults: credential.getClientExtensionResults?.() ?? {}
  };
  if (credential.authenticatorAttachment) result.authenticatorAttachment = credential.authenticatorAttachment;
  return result;
}

export function passkeySupported() {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator.credentials?.create === 'function' && typeof navigator.credentials?.get === 'function';
}
