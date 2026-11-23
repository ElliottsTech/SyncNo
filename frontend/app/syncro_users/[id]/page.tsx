'use client';
import { useState, useEffect, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import Badge from '../../../components/Badge';
import RawJsonView from '../../../components/RawJsonView';
import CollapsibleSection from '../../../components/CollapsibleSection';
import { usePageTitle } from '../../../lib/usePageTitle';
import { fetchJson, UnauthorizedError } from '../../../lib/fetch';

const API = '/api';

export default function SyncroUserDetail() {
  const { id } = useParams();
  const router = useRouter();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === 'admin';
  const [row, setRow] = useState<any>(null);
  const [notFound, setNotFound] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchJson(`${API}/syncro_users/${id}`)
      .then(user => {
        setRow(user);
        setName(user.name || '');
        setEmail(user.email || '');
      })
      .catch(e => { if (!(e instanceof UnauthorizedError)) setNotFound(true); });
  }, [id]);

  usePageTitle(row ? `${row.name || row.email || 'User'} — Syncno` : null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await fetchJson(`${API}/syncro_users/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email }),
      });
      setRow(updated);
      setName(updated.name || '');
      setEmail(updated.email || '');
      setEditing(false);
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : 'Failed to save');
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete this manual user? Time entries will show the id again.')) return;
    setSaving(true);
    setError(null);
    try {
      await fetchJson(`${API}/syncro_users/${id}`, { method: 'DELETE' });
      router.push('/syncro_users');
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : 'Failed to delete');
      }
      setSaving(false);
    }
  };

  if (notFound) return <p className="text-gray-500">Failed to load user.</p>;
  if (!row) return <p className="text-gray-500">Loading...</p>;

  const canEdit = isAdmin && !!row.manual;

  return (
    <div className="max-w-5xl mx-auto">
      <Link href="/syncro_users" className="text-blue-600 hover:underline text-sm">← Back to Syncro Users</Link>
      <div className="mt-4 bg-white rounded border">
        <div className="p-6 border-b flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">{row.name || row.email || row.id}</h1>
            <p className="text-gray-500 mt-1">{row.email || `Id ${row.id}`}</p>
          </div>
          <div className="flex gap-2 items-center">
            {row.manual ? <Badge variant="info">Manual</Badge> : <Badge variant="default">Synced</Badge>}
            {row.type && <Badge variant="info">{row.type}</Badge>}
            {row.disabled ? <Badge variant="danger">Disabled</Badge> : <Badge variant="success">Active</Badge>}
          </div>
        </div>
        <CollapsibleSection title="Details">
          {editing ? (
            <form onSubmit={save} className="grid grid-cols-2 gap-4 text-sm max-w-xl">
              <label className="col-span-2">
                <span className="text-gray-500">Id</span>
                <p className="font-mono mt-1">{row.id}</p>
              </label>
              <label>
                <span className="text-gray-500">Name</span>
                <input
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="mt-1 block w-full border rounded px-2 py-1"
                />
              </label>
              <label>
                <span className="text-gray-500">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="mt-1 block w-full border rounded px-2 py-1"
                />
              </label>
              <div className="col-span-2 flex gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-blue-600 text-white px-3 py-1.5 rounded text-sm hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => { setEditing(false); setName(row.name || ''); setEmail(row.email || ''); setError(null); }}
                  className="border px-3 py-1.5 rounded text-sm hover:bg-gray-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-2 gap-4 text-sm">
              <p><span className="text-gray-500">Id:</span> <span className="font-mono">{row.id}</span></p>
              <p><span className="text-gray-500">Email:</span> {row.email || '—'}</p>
              <p><span className="text-gray-500">First Name:</span> {row.first_name || '—'}</p>
              <p><span className="text-gray-500">Last Name:</span> {row.last_name || '—'}</p>
              <p><span className="text-gray-500">Type:</span> {row.type || '—'}</p>
              <p><span className="text-gray-500">Created:</span> {row.created_at ? new Date(row.created_at).toLocaleString() : '—'}</p>
            </div>
          )}
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          {canEdit && !editing && (
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="border px-3 py-1.5 rounded text-sm hover:bg-gray-50"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={remove}
                disabled={saving}
                className="border border-red-300 text-red-700 px-3 py-1.5 rounded text-sm hover:bg-red-50 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          )}
        </CollapsibleSection>
      </div>
      <RawJsonView rawJson={row.raw_json} label="Syncro User Raw JSON" />
    </div>
  );
}
