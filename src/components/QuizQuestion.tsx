import { useState, useEffect, useRef } from 'react';
import { Question, getQuestionOptions, getCorrectAnswerText } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, XCircle, Info, Flag, AlertTriangle, Send, Keyboard } from 'lucide-react';
import { playCorrectSound, playIncorrectSound } from '@/lib/sounds';
import TranslateButton, { TranslatedData } from '@/components/TranslateButton';
import { useLanguage } from '@/contexts/LanguageContext';
import { CATEGORY_LABELS, Category, type Language } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

interface QuizQuestionProps {
  question: Question;
  questionNumber: number;
  totalQuestions: number;
  selectedAnswer: string | undefined;
  onAnswer: (answer: string) => void;
  showFeedback: boolean;
  showTranslateButton?: boolean;
  allowFreeTranslate?: boolean;
  /** When true, the A–D option markers render as keyboard keys with a hint (exam on desktop). */
  showKeyHints?: boolean;
}

export default function QuizQuestion({
  question,
  questionNumber,
  totalQuestions,
  selectedAnswer,
  onAnswer,
  showFeedback,
  showTranslateButton = false,
  allowFreeTranslate = false,
  showKeyHints = false,
}: QuizQuestionProps) {
  const { language, setLanguage, t } = useLanguage();
  const [translatedData, setTranslatedData] = useState<TranslatedData | null>(null);

  const baseOptions = getQuestionOptions(question);
  const displayOptions = translatedData 
      ? ([translatedData.option_a, translatedData.option_b, translatedData.option_c, translatedData.option_d].filter(Boolean) as string[])
      : baseOptions;

  const correctAnswerText = getCorrectAnswerText(question);

  const isCorrect = selectedAnswer === correctAnswerText;
  const hasAnswered = selectedAnswer !== undefined;
  const soundPlayed = useRef(false);
  const [showReportForm, setShowReportForm] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const { user } = useAuth();

  // Translate category based on current language
  const categoryLabel = CATEGORY_LABELS[language as keyof typeof CATEGORY_LABELS]?.[question.category as Category] || question.category;

  useEffect(() => {
    if (showFeedback && hasAnswered && !soundPlayed.current) {
      soundPlayed.current = true;
      if (isCorrect) playCorrectSound();
      else playIncorrectSound();
    }
  }, [showFeedback, hasAnswered, isCorrect]);

  useEffect(() => {
    soundPlayed.current = false;
    setTranslatedData(null); // Reset translation on new question
  }, [question.id]);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex items-center justify-between">
        <Badge variant="outline" className="text-sm border-border/50">
          Question {questionNumber} sur {totalQuestions}
        </Badge>
        <Badge variant="secondary">{categoryLabel}</Badge>
      </div>

      <div className="mb-8">
        <h2 className="mb-4 text-xl font-bold text-foreground md:text-2xl">
          {translatedData?.question_text || question.question_text}
        </h2>

        {showTranslateButton && (
          <div className="flex items-center gap-2 flex-wrap mt-3">
            <TranslateButton
              questionId={question.id}
              onTranslated={setTranslatedData}
              allowFree={allowFreeTranslate}
            />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              className="text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-600 cursor-pointer hover:border-[#0055A4] focus:outline-none focus:ring-1 focus:ring-[#0055A4] transition-colors"
              aria-label="Langue"
            >
              <option value="fr">🇫🇷 Français</option>
              <option value="en">🇬🇧 English</option>
              <option value="ar">🇸🇦 العربية</option>
              <option value="es">🇪🇸 Español</option>
              <option value="pt">🇧🇷 Português</option>
              <option value="zh">🇨🇳 中文</option>
            </select>
          </div>
        )}

        {/* Report Button */}
        <div className="mt-2">
          {!showReportForm ? (
            <button
              onClick={() => setShowReportForm(true)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-orange-500 transition-colors font-medium"
            >
              <Flag className="h-3.5 w-3.5" />
              Signaler un problème
            </button>
          ) : (
            <div className="rounded-xl border border-orange-200 bg-orange-50/50 p-4 space-y-3 animate-in fade-in zoom-in-95 duration-200">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <AlertTriangle className="h-4 w-4 text-orange-500" />
                Signaler cette question
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: 'typo', label: 'Faute de frappe' },
                  { value: 'wrong_answer', label: 'Réponse incorrecte' },
                  { value: 'unclear', label: 'Question floue' },
                  { value: 'other', label: 'Autre problème' },
                ].map(opt => (
                  <button
                    key={opt.value}
                    onClick={() => setReportReason(opt.value)}
                    className={`text-xs font-medium px-3 py-2 rounded-lg border transition-all ${reportReason === opt.value
                      ? 'border-orange-400 bg-orange-100 text-orange-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'
                      }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-xs"
                  onClick={() => { setShowReportForm(false); setReportReason(''); }}
                >
                  Annuler
                </Button>
                <Button
                  size="sm"
                  className="text-xs bg-orange-500 hover:bg-orange-600 text-white gap-1.5"
                  disabled={!reportReason || isSubmittingReport}
                  onClick={async () => {
                    setIsSubmittingReport(true);
                    try {
                      const { error } = await supabase.functions.invoke('send-email', {
                        body: {
                          type: 'report',
                          data: {
                            questionId: question.id,
                            questionText: question.question_text,
                            reason: reportReason,
                            userId: user?.id,
                          }
                        }
                      });
                      if (error) throw error;
                      toast.success('Merci pour votre signalement ! Notre équipe va vérifier cette question.');
                      setShowReportForm(false);
                      setReportReason('');
                    } catch (err) {
                      console.error('Error reporting question:', err);
                      toast.error("Une erreur est survenue lors de l'envoi. Veuillez réessayer.");
                    } finally {
                      setIsSubmittingReport(false);
                    }
                  }}
                >
                  <Send className="h-3 w-3" />
                  {isSubmittingReport ? 'Envoi...' : 'Envoyer'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showKeyHints && (
        <div className="hidden sm:flex items-center gap-2 mb-3">
          <Keyboard className="h-3.5 w-3.5 text-primary shrink-0" />
          <p className="text-xs font-semibold text-muted-foreground">
            {t('quiz.kbd.answerHint')}
          </p>
        </div>
      )}

      <div className="space-y-3">
        {baseOptions.map((option, index) => {
          const isSelected = selectedAnswer === option;
          const isCorrectOption = option === correctAnswerText;
          const showCorrectHighlight = showFeedback && hasAnswered && isCorrectOption;
          const showIncorrectHighlight = showFeedback && isSelected && !isCorrect;

          const displayText = displayOptions[index] || option;

          return (
            <button
              key={index}
              onClick={() => onAnswer(option)}
              disabled={showFeedback && hasAnswered}
              className={`glass-card flex w-full items-center gap-4 rounded-lg border p-4 text-left transition-all ${showCorrectHighlight
                ? 'heartbeat border-primary/50'
                : showIncorrectHighlight
                  ? 'glitch border-destructive/50'
                  : isSelected
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border/30 hover:border-primary/30 hover:bg-primary/5'
                }`}
              style={
                showCorrectHighlight
                  ? { boxShadow: '0 0 25px -5px hsl(var(--success) / 0.4)' }
                  : showIncorrectHighlight
                    ? { boxShadow: '0 0 25px -5px hsl(var(--destructive) / 0.4)' }
                    : undefined
              }
            >
              {/* Option marker — styled as a keyboard key so learners see it's pressable (A–D / 1–4) */}
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-b-[3px] text-sm font-bold transition-all ${showCorrectHighlight
                  ? 'border-primary bg-primary text-primary-foreground'
                  : showIncorrectHighlight
                    ? 'border-destructive bg-destructive text-destructive-foreground'
                    : isSelected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border/70 bg-muted/40 text-muted-foreground group-hover:border-primary/40'
                  }`}
              >
                {String.fromCharCode(65 + index)}
              </span>
              <span className={`text-base ${isSelected ? 'font-medium text-foreground' : 'text-foreground'}`}>
                {displayText}
              </span>
              {showCorrectHighlight && <CheckCircle className="ml-auto h-5 w-5 text-primary" />}
              {showIncorrectHighlight && <XCircle className="ml-auto h-5 w-5 text-destructive" />}
            </button>
          );
        })}
      </div>

      {showFeedback && hasAnswered && (translatedData?.explanation || question.explanation) && (
        <div
          className={`mt-6 glass-card p-4 ${isCorrect
            ? 'shadow-[0_0_20px_hsl(var(--success)/0.15)]'
            : 'shadow-[0_0_20px_hsl(var(--destructive)/0.15)]'
            }`}
        >
          <div className="flex items-center gap-2 mb-2">
            {isCorrect ? (
              <CheckCircle className="h-5 w-5 text-primary" />
            ) : (
              <XCircle className="h-5 w-5 text-destructive" />
            )}
            <span className={`font-bold ${isCorrect ? 'text-primary' : 'text-destructive'}`}>
              {isCorrect ? 'Bonne réponse !' : 'Mauvaise réponse'}
            </span>
          </div>
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <p className="text-sm text-foreground">{translatedData?.explanation || question.explanation}</p>
          </div>
        </div>
      )}
    </div>
  );
}
