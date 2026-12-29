/** Shared rules for a project's uploaded photo. No server imports here. */

export const projectPhotoLimit = 8 * 1024 * 1024;
export const projectPhotoCropWidth = 1600;
export const projectPhotoCropHeight = 1000;
export const projectPhotoTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ProjectPhotoType = typeof projectPhotoTypes[number];

export const projectPhotoExtension: Record<ProjectPhotoType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const mimeByExtension: Record<string, ProjectPhotoType> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};

/** A bucket path that this app created for one project. */
export const projectPhotoPath = /^projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function isProjectPhotoType(value: string): value is ProjectPhotoType {
  return (projectPhotoTypes as readonly string[]).includes(value);
}

export function projectPhotoSignature(type: ProjectPhotoType, bytes: Uint8Array): boolean {
  if (type === 'image/png') {
    return bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (type === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return bytes.length >= 12
    && Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF'
    && Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP';
}

export function projectPhotoMime(path?: string | null): ProjectPhotoType | null {
  if (!path || !projectPhotoPath.test(path)) return null;
  const extension = path.slice(path.lastIndexOf('.') + 1);
  return mimeByExtension[extension] ?? null;
}

/** Only http(s) links and same-origin paths may render as a project image. */
export function safeProjectImageUrl(url?: string | null) {
  if (!url) return null;
  return /^https?:\/\//i.test(url) || (url.startsWith('/') && !url.startsWith('//')) ? url : null;
}

/**
 * The image shown for a project: the uploaded photo first, then the older
 * 3D renders link when no photo has been uploaded yet.
 */
export function projectImageSrc(project: { id: string; cover_image_path?: string | null; renders_url?: string | null }) {
  if (project.cover_image_path && projectPhotoPath.test(project.cover_image_path)) {
    const file = project.cover_image_path.slice(project.cover_image_path.lastIndexOf('/') + 1);
    return `/api/projects/${project.id}/photo?v=${encodeURIComponent(file)}`;
  }
  return safeProjectImageUrl(project.renders_url);
}
