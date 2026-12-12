import {
  type StorageBucket,
  STORAGE_BUCKET_CONFIG,
  isSafeStoragePath,
  normalizeSignedUrlTtl,
  validateStorageFileMeta,
} from './domainRules';
import { supabase } from './supabase';

export interface UploadMediaParams {
  bucket: StorageBucket;
  file: File;
  accessToken: string;
  vehicleId?: string;
  postKey?: string;
}

export interface UploadMediaResult {
  bucket: StorageBucket;
  path: string;
  publicUrl: string | null;
}

export async function uploadProtectedMedia({
  bucket,
  file,
  accessToken,
  vehicleId,
  postKey,
}: UploadMediaParams): Promise<UploadMediaResult> {
  if (!supabase) {
    throw new Error('Supabase não configurado no cliente.');
  }
  if (!accessToken.trim()) {
    throw new Error('Entre na sua conta antes de enviar arquivos.');
  }

  const metaCheck = validateStorageFileMeta({
    bucket,
    mimeType: file.type,
    fileSizeBytes: file.size,
  });
  if (!metaCheck.valid) {
    throw new Error(metaCheck.reason ?? 'Arquivo não permitido para upload.');
  }

  const prepRes = await fetch('/api/storage/upload-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      bucket,
      filename: file.name,
      mimeType: file.type,
      fileSizeBytes: file.size,
      vehicleId,
      postKey,
    }),
  });

  const prepBody = (await prepRes.json()) as {
    error?: string;
    path?: string;
    token?: string;
  };

  if (!prepRes.ok || !prepBody.path || !prepBody.token) {
    throw new Error(prepBody.error || 'Não foi possível autorizar o envio do arquivo.');
  }

  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .uploadToSignedUrl(prepBody.path, prepBody.token, file, {
      contentType: file.type,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Falha ao enviar arquivo para o Storage: ${uploadError.message}`);
  }

  if (STORAGE_BUCKET_CONFIG[bucket].isPublic && bucket === 'avatars') {
    const { data } = supabase.storage.from('avatars').getPublicUrl(prepBody.path);
    return {
      bucket,
      path: prepBody.path,
      publicUrl: data.publicUrl,
    };
  }

  // Buckets privados (vehicle-photos e post-media) nunca expõem URL pública permanente
  return {
    bucket,
    path: prepBody.path,
    publicUrl: null,
  };
}

export async function getAuthorizedSignedMediaUrl(params: {
  bucket: 'vehicle-photos' | 'post-media';
  path: string;
  accessToken?: string | null;
  expiresInSeconds?: number;
}): Promise<string> {
  if (!isSafeStoragePath(params.path)) {
    throw new Error('Caminho de arquivo inválido.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.accessToken?.trim()) {
    headers.Authorization = `Bearer ${params.accessToken.trim()}`;
  }

  const res = await fetch('/api/storage/signed-url', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      bucket: params.bucket,
      path: params.path,
      expiresInSeconds: normalizeSignedUrlTtl(params.expiresInSeconds),
    }),
  });

  const body = (await res.json()) as { signedUrl?: string; error?: string };
  if (!res.ok || !body.signedUrl) {
    throw new Error(body.error || 'Acesso negado ao arquivo privado.');
  }

  return body.signedUrl;
}

export async function getAuthorizedSignedMediaBatch(params: {
  items: Array<{ bucket: 'vehicle-photos' | 'post-media'; path: string }>;
  accessToken?: string | null;
  expiresInSeconds?: number;
}): Promise<Record<string, string>> {
  const validItems = params.items.filter((item) => isSafeStoragePath(item.path));
  if (validItems.length === 0) return {};

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.accessToken?.trim()) {
    headers.Authorization = `Bearer ${params.accessToken.trim()}`;
  }

  const res = await fetch('/api/storage/signed-urls', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      items: validItems.slice(0, 40),
      expiresInSeconds: normalizeSignedUrlTtl(params.expiresInSeconds),
    }),
  });

  if (!res.ok) {
    return {};
  }

  const body = (await res.json()) as {
    results?: Array<{ path: string; authorized: boolean; signedUrl: string | null }>;
  };

  const map: Record<string, string> = {};
  for (const item of body.results ?? []) {
    if (item.authorized && item.signedUrl) {
      map[item.path] = item.signedUrl;
    }
  }
  return map;
}

export function getPublicAvatarUrl(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!supabase || !isSafeStoragePath(trimmed)) return null;
  const { data } = supabase.storage.from('avatars').getPublicUrl(trimmed);
  return data.publicUrl;
}

export async function deleteOwnedMediaObject(params: {
  bucket: StorageBucket;
  path: string;
  accessToken: string;
}): Promise<void> {
  const res = await fetch('/api/storage/object', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.accessToken}`,
    },
    body: JSON.stringify({
      bucket: params.bucket,
      path: params.path,
    }),
  });

  const body = (await res.json()) as { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Falha ao remover arquivo do Storage.');
  }
}
