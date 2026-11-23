'use client';
import { useState, useEffect, useCallback, type FormEvent } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import DataTable, { type Column } from '../../components/DataTable';
import Badge from '../../components/Badge';
import Pagination from '../../components/Pagination';
import { useListState } from '../../lib/useUrlState';
import { usePageTitle } from '../../lib/usePageTitle';
import { fetchJson, UnauthorizedError } from '../../lib/fetch';

const API = '/api';

export default function SyncroUsersPage() {
  usePageTitle('Syncro Users — Syncno');
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === 'admin';
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0 });
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [addId, setAddId] = useState('');
  const [addName, setAddName] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [listState, { setPage, setSort, setFilters }] = useListState({
    page: 1, sortCol: 'email', sortDir: 'asc', columnFilters: {},
  });

  const fetchRows = useCallback(() => {
    setLoading(true);
    const { page, sortCol, sortDir, columnFilters } = listState;
    const sort = sortCol && sortDir ? `&sortCol=${sortCol}&sortDir=${sortDir}` : '';
    const colFilters = Object.entries(columnFilters)
      .filter(([_, v]) => v)
      .map(([k, v]) => `&filter_${k}=${encodeURIComponent(v)}`)
      .join('');
    fetchJson(`${API}/syncro_users?page=${page}&limit=50${sort}${colFilters}`)
      .then(d => { setRows(d.data || []); setPagination(d.pagination || { page: 1, limit: 50, total: 0 }); setLoading(false); })
      .catch(e => { if (!(e instanceof UnauthorizedError)) { setRows([]); setLoading(false); } });
  }, [listState]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  const submitAdd = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await fetchJson(`${API}/syncro_users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: Number(addId),
          name: addName,
          email: addEmail,
        }),
      });
      setAddId('');
      setAddName('');
      setAddEmail('');
      setShowAdd(false);
      fetchRows();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setFormError(err instanceof Error ? err.message : 'Failed to add user');
      }
    } finally {
      setSaving(false);
    }
  };

  const columns: Column[] = [
    { key: 'id', label: 'Id', render: v => <span className="font-mono text-xs">{v}</span> },
    {
      key: 'email', label: 'Email',
      render: (v, row) => <Link href={`/syncro_users/${row.id}`} className="text-blue-600 hover:underline font-medium">{v || row.name || row.id}</Link>,
    },
    { key: 'name', label: 'Name' },
    {
      key: 'manual', label: 'Source',
      render: v => v ? <Badge variant="info">Manual</Badge> : <Badge variant="default">Synced</Badge>,
    },
    { key: 'type', label: 'Type' },
    { key: 'disabled', label: 'Status', render: v => v ? <Badge variant="danger">Disabled</Badge> : <Badge variant="success">Active</Badge> },
    { key: 'created_at', filter: 'dateRange', label: 'Created', render: v => v ? new Date(v).toLocaleDateString() : '' },
  ];

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Syncro Users</h1>
        {isAdmin && (
          <button
            type="button"
            onClick={() => { setShowAdd(v => !v); setFormError(null); }}
            className="bg-blue-600 text-white px-4 py-2 rounded text-sm hover:bg-blue-700"
          >
            Add former user
          </button>
        )}
      </div>

      {isAdmin && showAdd && (
        <form onSubmit={submitAdd} className="mb-6 bg-white border rounded p-4">
          <p className="text-sm text-gray-600 mb-3">
            Add a Syncro user id that no longer exists in Syncro. Time entries with that id will show this name.
          </p>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-sm">
              <span className="block text-gray-500 mb-1">Syncro user id</span>
              <input
                required
                inputMode="numeric"
                value={addId}
                onChange={e => setAddId(e.target.value)}
                className="border rounded px-2 py-1 w-36 font-mono text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-500 mb-1">Name</span>
              <input
                required
                value={addName}
                onChange={e => setAddName(e.target.value)}
                className="border rounded px-2 py-1 w-56 text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-500 mb-1">Email (optional)</span>
              <input
                type="email"
                value={addEmail}
                onChange={e => setAddEmail(e.target.value)}
                className="border rounded px-2 py-1 w-64 text-sm"
              />
            </label>
            <button
              type="submit"
              disabled={saving}
              className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {formError && <p className="mt-3 text-sm text-red-600">{formError}</p>}
        </form>
      )}

      <DataTable
        columns={columns}
        data={rows}
        serverSide
        sortCol={listState.sortCol}
        sortDir={listState.sortDir}
        onSortChange={(col, dir) => setSort(col, dir)}
        onFilterChange={setFilters}
        loading={loading}
        rowClassName={(row: any) => !row.synced && !row.manual ? 'bg-red-50' : ''}
      />
      <Pagination page={pagination.page} limit={pagination.limit} total={pagination.total} onPageChange={setPage} />
    </div>
  );
}
