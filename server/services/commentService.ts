import {
  type PostStatus,
  commentCreateSchema,
  commentUpdateSchema,
  isValidUuid,
} from '../../src/lib/domainRules.ts';
import { getServerSupabaseAdmin } from '../supabase.ts';
import type { AuthenticatedActor } from './authService.ts';
import { ServiceError, mapDatabaseError } from './errors.ts';

export interface CommentRecord {
  id: string;
  post_id: string;
  author_id: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface CommentServicePort {
  findPostMeta(postId: string): Promise<{
    id: string;
    author_id: string;
    status: PostStatus;
  } | null>;
  listComments(postId: string): Promise<CommentRecord[]>;
  findCommentById(commentId: string): Promise<CommentRecord | null>;
  insertComment(payload: {
    post_id: string;
    author_id: string;
    content: string;
  }): Promise<CommentRecord>;
  updateComment(commentId: string, content: string): Promise<CommentRecord>;
  deleteComment(commentId: string): Promise<void>;
}

export function createSupabaseCommentPort(): CommentServicePort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(503, 'SERVICE_UNAVAILABLE', 'Supabase não configurado no servidor.');
  }

  return {
    async findPostMeta(postId: string) {
      const { data, error } = await admin
        .from('posts')
        .select('id, author_id, status')
        .eq('id', postId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao consultar publicação.');
      return (data as { id: string; author_id: string; status: PostStatus } | null) ?? null;
    },
    async listComments(postId: string) {
      const { data, error } = await admin
        .from('post_comments')
        .select('id, post_id, author_id, content, created_at, updated_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: true });
      if (error) throw mapDatabaseError(error, 'Falha ao carregar comentários.');
      return (data ?? []) as CommentRecord[];
    },
    async findCommentById(commentId: string) {
      const { data, error } = await admin
        .from('post_comments')
        .select('id, post_id, author_id, content, created_at, updated_at')
        .eq('id', commentId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao localizar comentário.');
      return (data as CommentRecord | null) ?? null;
    },
    async insertComment(payload) {
      const { data, error } = await admin
        .from('post_comments')
        .insert(payload)
        .select('id, post_id, author_id, content, created_at, updated_at')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao publicar comentário.');
      return data as CommentRecord;
    },
    async updateComment(commentId: string, content: string) {
      const { data, error } = await admin
        .from('post_comments')
        .update({ content })
        .eq('id', commentId)
        .select('id, post_id, author_id, content, created_at, updated_at')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao atualizar comentário.');
      return data as CommentRecord;
    },
    async deleteComment(commentId: string) {
      const { error } = await admin.from('post_comments').delete().eq('id', commentId);
      if (error) throw mapDatabaseError(error, 'Falha ao excluir comentário.');
    },
  };
}

export async function listPostComments(
  actor: AuthenticatedActor | null,
  postId: string,
  port?: CommentServicePort,
): Promise<CommentRecord[]> {
  if (!isValidUuid(postId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID da publicação inválido.');
  }
  const servicePort = port ?? createSupabaseCommentPort();
  const post = await servicePort.findPostMeta(postId);
  if (!post) {
    throw new ServiceError(404, 'NOT_FOUND', 'Publicação não encontrada.');
  }
  if (post.status === 'removed' || (post.status === 'hidden' && actor?.userId !== post.author_id)) {
    throw new ServiceError(403, 'FORBIDDEN', 'Comentários indisponíveis para esta publicação.');
  }
  return servicePort.listComments(postId);
}

export async function createPostComment(
  actor: AuthenticatedActor,
  postId: string,
  rawInput: unknown,
  port?: CommentServicePort,
): Promise<CommentRecord> {
  if (!isValidUuid(postId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID da publicação inválido.');
  }

  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  if ('author_id' in rawObj || 'authorId' in rawObj || 'post_id' in rawObj || 'postId' in rawObj) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'Autoria e publicação vinculada são definidas exclusivamente pelo servidor.',
    );
  }

  const parsed = commentCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Comentário inválido.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseCommentPort();
  const post = await servicePort.findPostMeta(postId);
  if (!post) {
    throw new ServiceError(404, 'NOT_FOUND', 'Publicação não encontrada.');
  }

  if (post.status !== 'active') {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Não é possível comentar em uma publicação removida ou indisponível.',
    );
  }

  return servicePort.insertComment({
    post_id: postId,
    author_id: actor.userId,
    content: parsed.data.content,
  });
}

export async function updatePostComment(
  actor: AuthenticatedActor,
  commentId: string,
  rawInput: unknown,
  port?: CommentServicePort,
): Promise<CommentRecord> {
  if (!isValidUuid(commentId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID do comentário inválido.');
  }

  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  if ('author_id' in rawObj || 'authorId' in rawObj || 'post_id' in rawObj || 'postId' in rawObj) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'Não é permitido alterar o autor ou mover o comentário para outra publicação.',
    );
  }

  const parsed = commentUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Comentário inválido.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseCommentPort();
  const existing = await servicePort.findCommentById(commentId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Comentário não encontrado.');
  }

  if (existing.author_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Você não tem permissão para editar o comentário de outro membro.',
    );
  }

  const post = await servicePort.findPostMeta(existing.post_id);
  if (!post || post.status !== 'active') {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Comentário não pode ser editado porque a publicação está indisponível.',
    );
  }

  return servicePort.updateComment(commentId, parsed.data.content);
}

export async function deletePostComment(
  actor: AuthenticatedActor,
  commentId: string,
  port?: CommentServicePort,
): Promise<{ deleted: true; commentId: string }> {
  if (!isValidUuid(commentId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID do comentário inválido.');
  }

  const servicePort = port ?? createSupabaseCommentPort();
  const existing = await servicePort.findCommentById(commentId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Comentário não encontrado.');
  }

  const post = await servicePort.findPostMeta(existing.post_id);
  const isCommentAuthor = existing.author_id === actor.userId;
  const isPostAuthor = post?.author_id === actor.userId;

  if (!isCommentAuthor && !isPostAuthor) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Apenas o autor do comentário ou o autor da publicação pode excluí-lo.',
    );
  }

  await servicePort.deleteComment(commentId);
  return { deleted: true, commentId };
}
