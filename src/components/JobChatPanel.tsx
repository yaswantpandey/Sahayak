import { useEffect, useState, type FormEvent } from 'react';
import { PhoneCall, Send } from 'lucide-react';
import { api } from '../lib/api.ts';
import { getRealtimeSocket, joinJobRoom, leaveJobRoom } from '../lib/socket.ts';
import type { JobChatMessage, Language, UserRole } from '../shared/types.ts';

interface Props {
  jobId: string;
  lang: Language;
  currentUserId: string;
  currentRole: UserRole;
  counterpartyPhone?: string | null;
  counterpartyLabel: string;
}

const QUICK_REPLIES = {
  driver: [
    { en: 'Parked near left shoulder', hi: 'बाएँ किनारे पर खड़ा हूँ' },
    { en: 'Please call when 5 min away', hi: '5 मिनट पहले कॉल करें' },
  ],
  mechanic: [
    { en: 'On the way now', hi: 'अभी रास्ते में हूँ' },
    { en: 'Reached landmark, looking for truck', hi: 'लैंडमार्क पर पहुँच गया हूँ' },
  ],
};

export function JobChatPanel({
  jobId,
  lang,
  currentUserId,
  currentRole,
  counterpartyPhone,
  counterpartyLabel,
}: Props) {
  const [messages, setMessages] = useState<JobChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    joinJobRoom(jobId);

    const refresh = () => api
      .getJobMessages(jobId)
      .then((res) => {
        if (active) setMessages(res.messages);
      })
      .catch(() => {});

    const socket = getRealtimeSocket();
    void refresh();
    const timer = socket ? undefined : window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void refresh();
    }, 8000);
    const onMessage = (msg: JobChatMessage) => {
      if (msg.jobId !== jobId) return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };
    socket?.on('chat:message', onMessage);

    return () => {
      active = false;
      window.clearInterval(timer);
      socket?.off('chat:message', onMessage);
      leaveJobRoom(jobId);
    };
  }, [jobId]);

  const sendText = async (text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const res = await api.sendJobMessage(jobId, clean);
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setDraft('');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendText(draft);
  };

  const quick = currentRole === 'mechanic' ? QUICK_REPLIES.mechanic : QUICK_REPLIES.driver;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">
          {lang === 'hi' ? 'लाइव चैट' : 'Live Chat'} · {counterpartyLabel}
        </h3>
        {counterpartyPhone && (
          <a
            href={`tel:${counterpartyPhone}`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
          >
            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{lang === 'hi' ? 'कॉल करें' : 'Call'}</span>
          </a>
        )}
      </div>

      <div className="max-h-48 overflow-y-auto space-y-2 rounded-lg bg-white border border-slate-200 p-3">
        {messages.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-4">
            {lang === 'hi' ? 'अभी कोई संदेश नहीं।' : 'No messages yet.'}
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.senderId === currentUserId;
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[82%] rounded-xl px-3 py-2 text-sm ${
                    mine
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-900 border border-slate-200'
                  }`}
                >
                  <p>{m.text}</p>
                  <p
                    className={`mt-0.5 text-[10px] tabular-nums ${
                      mine ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {m.senderName} ·{' '}
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {quick.map((q) => (
          <button
            key={q.en}
            type="button"
            disabled={busy}
            onClick={() => void sendText(lang === 'hi' ? q.hi : q.en)}
            className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {lang === 'hi' ? q.hi : q.en}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={lang === 'hi' ? 'संदेश लिखें...' : 'Write a message...'}
          className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          aria-label="Send message"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
