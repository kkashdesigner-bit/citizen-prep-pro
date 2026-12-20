import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Question } from '@/lib/types';
import { useAuth } from '@/hooks/useAuth';

export interface ClassDetailData {
    class_number: number;
    title: string;
    description: string;
    estimated_minutes: number;
    content_markdown: string;
    questions: Question[];
    /** Server refused the lesson content (get_class_content returned NULL). */
    locked: boolean;
}

const CLASS_COLUMNS = 'id, path_id, class_number, title, description, estimated_minutes, created_at';

/** Lesson text from get_class_content: a string, an object or a one-row array. */
function contentFrom(data: unknown): string | null {
    if (data == null) return null;
    if (typeof data === 'string') return data;
    const row = Array.isArray(data) ? data[0] : data;
    if (row && typeof row === 'object') {
        const r = row as Record<string, unknown>;
        const v = r.content ?? r.content_markdown ?? r.get_class_content;
        return typeof v === 'string' ? v : null;
    }
    return null;
}

const QUESTIONS_PER_CLASS = 5;

/** Shuffle an array (Fisher-Yates) */
function shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

export function useClassDetail(classId?: string) {
    const { user } = useAuth();
    const [data, setData] = useState<ClassDetailData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchClassData = useCallback(async () => {
        if (!classId) return;

        // Guard against stale/legacy non-UUID ids (e.g. old bookmarked numeric URLs).
        // Querying a uuid column with "480" throws Postgres 22P02; treat as not-found.
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(classId);
        if (!isUuid) {
            setError("Classe introuvable.");
            setLoading(false);
            return;
        }

        setLoading(true);
        try {
            // 1. Class metadata only (explicit columns: the lesson text is not read here)
            const { data: classInfo, error: classInfoErr } = await (supabase as any)
                .from('classes')
                .select(CLASS_COLUMNS)
                .eq('id', classId)
                .maybeSingle();

            if (classInfoErr) throw classInfoErr;
            if (!classInfo) {
                throw new Error("Classe introuvable.");
            }

            // 2. Lesson text through get_class_content (the server decides access).
            //    NULL → locked. Older backends use the compatibility
            //    path below.
            let content: string | null;
            const { data: rpcData, error: rpcErr } = await (supabase as any)
                .rpc('get_class_content', { p_class_id: classId });
            if (rpcErr && rpcErr.code === 'PGRST202') {
                const { data: legacy } = await (supabase as any)
                    .from('classes')
                    .select('content')
                    .eq('id', classId)
                    .maybeSingle();
                content = (legacy?.content as string | null) ?? '';
            } else if (rpcErr) {
                throw rpcErr;
            } else {
                content = contentFrom(rpcData);
            }

            if (content === null) {
                setData({
                    class_number: classInfo.class_number,
                    title: classInfo.title,
                    description: classInfo.description || '',
                    estimated_minutes: classInfo.estimated_minutes,
                    content_markdown: '',
                    questions: [],
                    locked: true,
                });
                return;
            }

            // 3. Fetch the user's already-answered question IDs to avoid repeats.
            //    Source of truth is user_answers (every answer is recorded there).
            //    The legacy profiles.used_questions column was only ever written for
            //    *passed parcours quizzes* and is empty for virtually all users, so
            //    relying on it made this "avoid repeats" filter a no-op.
            let usedIds: number[] = [];
            if (user) {
                const { data: answeredData } = await supabase
                    .from('user_answers' as any)
                    .select('question_id')
                    .eq('user_id', user.id);

                if (answeredData) {
                    usedIds = [...new Set(
                        (answeredData as any[])
                            .map(r => Number(r.question_id))
                            .filter(n => !isNaN(n))
                    )];
                }
            }

            // 4. Pull a pool of random questions from the `questions` table, excluding used ones
            let validQuestions: Question[] = [];

            // First check if there are manually mapped questions for this class
            const { data: qLinks } = await (supabase as any)
                .from('class_questions')
                .select('question_id')
                .eq('class_id', classId);

            if (qLinks && qLinks.length > 0) {
                // Use manually mapped questions
                const questionIds = qLinks.map(q => q.question_id);
                const { data: rawQuestions } = await supabase
                    .from('questions')
                    .select('*')
                    .in('id', questionIds);
                // Deduplicate by question_text — keep one per unique question
                const seenTexts = new Set<string>();
                validQuestions = shuffle((rawQuestions || []) as Question[]).filter(q => {
                    if (seenTexts.has(q.question_text)) return false;
                    seenTexts.add(q.question_text);
                    return true;
                });
            } else {
                // Dynamic: fetch random unseen questions from the full pool
                let query = supabase
                    .from('questions')
                    .select('*')
                    .limit(200);

                // Exclude already-answered questions if any.
                // Cap the exclusion list so the request URL can't blow past length limits
                // for very active users (matches the cap used in useQuiz).
                if (usedIds.length > 0) {
                    query = query.not('id', 'in', `(${usedIds.slice(0, 1500).join(',')})`);
                }

                const { data: poolQuestions, error: poolErr } = await query;
                if (poolErr) throw poolErr;

                // Deduplicate and shuffle
                const seen = new Set<string>();
                validQuestions = shuffle((poolQuestions || []) as Question[]).filter(q => {
                    if (seen.has(q.question_text)) return false;
                    seen.add(q.question_text);
                    return true;
                });
            }

            setData({
                class_number: classInfo.class_number,
                title: classInfo.title,
                description: classInfo.description || '',
                estimated_minutes: classInfo.estimated_minutes,
                content_markdown: content || '## Contenu à venir\n\nCette leçon sera disponible prochainement.',
                questions: validQuestions,
                locked: false,
            });

        } catch (err: any) {
            console.error("Failed to load class data:", err);
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, [classId, user]);

    useEffect(() => {
        fetchClassData();
    }, [fetchClassData]);

    return { data, loading, error };
}

