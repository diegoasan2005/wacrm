'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CalendarClock, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { SettingsPanelHead } from './settings-panel-head';

interface ApprovedTemplate {
  id: string;
  name: string;
  language: string | null;
}

/**
 * Agenda templates card — binds the account's APPROVED WhatsApp
 * templates to the two agenda-history message types (reminder and
 * come-back invitation). Account-wide: one admin chooses, every
 * member (agents included) sends with the same templates.
 * Unbound types fall back to the free-text templates.
 */
export function AgendaTemplatesCard() {
  const supabase = createClient();
  const {
    accountId,
    account,
    canEditSettings,
    profileLoading,
    refreshProfile,
  } = useAuth();
  const t = useTranslations('Settings.templates.agenda');

  const [templates, setTemplates] = useState<ApprovedTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [reminderId, setReminderId] = useState('');
  const [invitationId, setInvitationId] = useState('');
  const [saving, setSaving] = useState(false);

  // Solo las APPROVED pueden enviarse vía Meta — el mismo criterio
  // que ya usa el selector de plantillas de Difusiones.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('message_templates')
        .select('id, name, language')
        .eq('status', 'APPROVED')
        .order('created_at', { ascending: false });
      if (cancelled) return;
      if (!error) setTemplates((data ?? []) as ApprovedTemplate[]);
      setLoadingTemplates(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  // Sincroniza cuando la cuenta resuelve o vuelve del refreshProfile.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mismo patrón de deals-settings: espejo local del valor de la cuenta
    setReminderId(account?.reminder_template_id ?? '');
    setInvitationId(account?.invitation_template_id ?? '');
  }, [account?.reminder_template_id, account?.invitation_template_id]);

  const dirty =
    reminderId !== (account?.reminder_template_id ?? '') ||
    invitationId !== (account?.invitation_template_id ?? '');

  async function handleSave() {
    if (!accountId || !dirty) return;
    setSaving(true);
    const { error } = await supabase
      .from('accounts')
      .update({
        reminder_template_id: reminderId === '' ? null : reminderId,
        invitation_template_id: invitationId === '' ? null : invitationId,
      })
      .eq('id', accountId);
    if (error) {
      toast.error(t('saveFailed'));
      setSaving(false);
      return;
    }
    await refreshProfile();
    setSaving(false);
    toast.success(t('saveSuccess'));
  }

  function renderSelect(
    id: 'reminder' | 'invitation',
    label: string,
    value: string,
    onChange: (v: string) => void
  ) {
    return (
      <div className="grid gap-2">
        <Label className="text-muted-foreground">{label}</Label>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={!canEditSettings || profileLoading || loadingTemplates}
          className="border-border bg-muted text-foreground focus:border-primary focus:ring-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none focus:ring-1 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <option value="">{t('noneOption')}</option>
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name}
              {tpl.language ? ` (${tpl.language})` : ''}
            </option>
          ))}
        </select>
        {id === 'invitation' && (
          <p className="text-muted-foreground text-xs">{t('invitationHint')}</p>
        )}
      </div>
    );
  }

  return (
    <section className="animate-in fade-in-50 max-w-2xl duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground flex items-center gap-2">
            <CalendarClock className="text-primary size-4" />
            {t('cardTitle')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('cardDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {renderSelect(
            'reminder',
            t('reminderLabel'),
            reminderId,
            setReminderId
          )}
          {renderSelect(
            'invitation',
            t('invitationLabel'),
            invitationId,
            setInvitationId
          )}

          {!canEditSettings && (
            <p className="text-muted-foreground text-xs">
              {t('adminOnlyHint')}
            </p>
          )}

          {canEditSettings && (
            <Button
              onClick={handleSave}
              disabled={saving || !dirty}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {saving ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('saving')}
                </>
              ) : (
                t('save')
              )}
            </Button>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
