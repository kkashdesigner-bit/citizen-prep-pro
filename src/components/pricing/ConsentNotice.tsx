import { Link } from 'react-router-dom';
import { useLanguage } from '@/contexts/LanguageContext';
import { cn } from '@/lib/utils';

/**
 * Withdrawal-right waiver shown above buy buttons: buying asks for immediate
 * access and gives up the 14-day withdrawal right. Links to the CGV (/terms).
 */
export default function ConsentNotice({ className }: { className?: string }) {
  const { t } = useLanguage();
  return (
    <p className={cn('text-xs leading-relaxed', className)}>
      {t('pricing.consent')}{' '}
      <Link to="/terms" className="font-semibold underline underline-offset-2 hover:no-underline">
        {t('pricing.consent.terms')}
      </Link>
    </p>
  );
}
