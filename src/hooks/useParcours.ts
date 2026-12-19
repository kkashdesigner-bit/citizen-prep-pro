import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile } from '@/hooks/useUserProfile';

export interface ParcoursClass {
    id: string;
    class_number: number;
    title: string;
    description: string;
    estimated_minutes: number;
}

export interface ClassProgress {
    class_id: string;
    status: 'not_started' | 'in_progress' | 'completed';
    score: number;
    attempts_count: number;
    completed_at: string | null;
}

export function useParcours() {
    const { user } = useAuth();
    const { profile } = useUserProfile();

    const [classes, setClasses] = useState<ParcoursClass[]>([]);
    const [progress, setProgress] = useState<Record<string, ClassProgress>>({});
    const [questionCounts, setQuestionCounts] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    // Which user/goal the current data belongs to. Lets callers tell "loaded for
    // this user" apart from the render between auth resolving and the refetch.
    const fetchKey = user ? `${user.id}:${profile?.goal_type || 'naturalisation'}` : null;
    const [loadedKey, setLoadedKey] = useState<string | null | undefined>(undefined);

    const fetchParcoursData = useCallback(async () => {
        if (!user) {
            setLoadedKey(null);
            setLoading(false);
            return;
        }

        setLoading(true);
        try {
            // 1. Fetch the path for the user's goal (or default to naturalisation)
            const goalType = profile?.goal_type || 'naturalisation';
            const { data: pathData, error: pathError } = await (supabase as any)
                .from('learning_paths')
                .select('id')
                .eq('persona_goal', goalType)
                .limit(1)
                .maybeSingle();

            if (pathError) throw pathError;

            let pathId = pathData?.id;

            // Fallback: if no specific path exists for this persona_goal, get ANY path
            if (!pathId) {
                const { data: fallbackPath } = await (supabase as any).from('learning_paths').select('id').limit(1).maybeSingle();
                pathId = fallbackPath?.id;
            }

            if (!pathId) {
                setClasses([]);
                setProgress({});
                return;
            }


            // 2. Fetch classes for this path
            const { data: classData, error: classError } = await (supabase as any)
                .from('classes')
                .select('id, class_number, title, description, estimated_minutes')
                .eq('path_id', pathId)
                .order('class_number', { ascending: true });

            if (classError) throw classError;
            setClasses((classData || []) as ParcoursClass[]);

            // 3. Fetch user progress
            const { data: progressData, error: progressError } = await (supabase as any)
                .from('user_class_progress')
                .select('*')
                .eq('user_id', user.id);

            if (progressError) throw progressError;

            const progressMap: Record<string, ClassProgress> = {};
            (progressData || []).forEach((p: any) => {
                progressMap[p.class_id] = p as ClassProgress;
            });
            setProgress(progressMap);

            // 4. Fetch question counts per class
            const classIds = (classData || []).map((c: any) => c.id);
            if (classIds.length > 0) {
                const { data: qLinks } = await (supabase as any)
                    .from('class_questions')
                    .select('class_id')
                    .in('class_id', classIds);

                const counts: Record<string, number> = {};
                (qLinks || []).forEach((row: any) => {
                    counts[row.class_id] = (counts[row.class_id] || 0) + 1;
                });
                setQuestionCounts(counts);
            }

        } catch (err: any) {
            console.error('Error fetching parcours:', err);
            setError(err.message);
        } finally {
            setLoadedKey(fetchKey);
            setLoading(false);
        }
    }, [user, profile, fetchKey]);

    useEffect(() => {
        fetchParcoursData();
    }, [fetchParcoursData]);

    const updateProgress = async (classId: string, score: number, passed: boolean) => {
        if (!user) return;

        try {
            const status = passed ? 'completed' : 'in_progress';
            const now = new Date().toISOString();

            // Check if progress already exists to update it rather than insert
            const { data: existing } = await (supabase as any)
                .from('user_class_progress')
                .select('attempts_count, score, completed_at')
                .eq('user_id', user.id)
                .eq('class_id', classId)
                .maybeSingle();

            if (existing) {
                await (supabase as any)
                    .from('user_class_progress')
                    .update({
                        status,
                        score: Math.max(existing.score || 0, score),
                        attempts_count: (existing.attempts_count || 0) + 1,
                        completed_at: passed && !existing.completed_at ? now : existing.completed_at
                    })
                    .eq('user_id', user.id)
                    .eq('class_id', classId);
            } else {
                await (supabase as any)
                    .from('user_class_progress')
                    .insert({
                        user_id: user.id,
                        class_id: classId,
                        status,
                        score,
                        attempts_count: 1,
                        completed_at: passed ? now : null
                    });
            }

            // Refresh local data to match DB
            await fetchParcoursData();
        } catch (err) {
            console.error("Failed to update progress", err);
            throw err;
        }
    };

    /** True once data has been fetched for the current user + goal (not just "not loading"). */
    const ready = !loading && loadedKey === fetchKey;

    return { classes, progress, questionCounts, loading, ready, error, updateProgress, refetch: fetchParcoursData };
}
