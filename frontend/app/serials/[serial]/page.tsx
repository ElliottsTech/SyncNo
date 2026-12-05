'use client';
import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import Badge from '../../../components/Badge';
import RawJsonView from '../../../components/RawJsonView';
import { usePageTitle } from '../../../lib/usePageTitle';
import { fetchJson, UnauthorizedError } from '../../../lib/fetch';

const API = '/api';

function CollapsibleSection({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="border-t">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex justify-between items-center p-4 hover:bg-gray-50 text-left"
      >
        <h2 className="font-semibold">
          {title}
          {count !== undefined && count > 0 && (
            <span className="ml-2 text-sm text-gray-500">({count})</span>
          )}
        </h2>
        <span className="text-gray-400">{open ? '▲' : '▼'}</span>
      </button>
      {open && <div className="p-4 pt-0">{children}</div>}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-gray-500 text-sm">{children}</p>;
}

export default function SerialDetail() {
  const { serial } = useParams();
  const router = useRouter();
  const serialStr = decodeURIComponent(Array.isArray(serial) ? serial[0] : serial);
  const [data, setData] = useState<any>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    fetchJson(`${API}/serials/${encodeURIComponent(serialStr)}`)
      .then(setData)
      // 404 (and any other non-auth failure) → show the not-found state, as
      // before. UnauthorizedError already triggered a redirect.
      .catch(e => { if (!(e instanceof UnauthorizedError)) setNotFound(true); });
  }, [serialStr]);

  usePageTitle(data?.serial ? `Serial ${data.serial.serial_number} — Syncno` : null);

  if (notFound) {
    return (
      <div className="max-w-7xl mx-auto">
        <button onClick={() => router.back()} className="text-blue-600 hover:underline text-sm">← Back</button>
        <p className="mt-4 text-gray-700">Serial <span className="font-mono">{serialStr}</span> not found in DB.</p>
      </div>
    );
  }
  if (!data) return <p className="text-gray-500">Loading...</p>;

  const { serial: s, product, poReason, poError } = data;
  const purchaseOrders = data.purchase_orders || (data.po ? [data.po] : []);
  const invoices = data.invoices || (data.invoice ? [data.invoice] : []);
  const tickets = data.tickets || (data.ticket ? [data.ticket] : []);
  const estimates = data.estimates || (data.estimate ? [data.estimate] : []);
  const assets = data.assets || (data.asset ? [data.asset] : []);
  const customers = data.customers || [];
  const fmtMoney = (v: any) => {
    const n = parseFloat(v);
    return isNaN(n) ? v : `$${n.toFixed(2)}`;
  };
  const fmtDate = (v: string) => v ? new Date(v).toLocaleDateString() : '';

  const hasLinks = invoices.length > 0 || tickets.length > 0 || estimates.length > 0 || assets.length > 0;

  // Related records are read from the local archive. Nothing on this page
  // calls Syncro.
  const poEmptyMessage = (() => {
    switch (poReason) {
      case 'not_synced':
        return 'Not archived yet. Save a Syncro web session cookie, then run Archive serial history on the Sync page. This page reads only the local database.';
      case 'no_po':
        return 'Archived serial history has no purchase order for this serial.';
      case 'missing':
        return 'The archived history names a purchase order that is not in the local database.';
      case 'no_product':
        return 'No product linked to this serial, so a purchase order was not archived.';
      case 'not_configured':
      case 'expired':
      case 'error':
        return poError
          ? `Purchase order was not archived: ${poError}`
          : 'Purchase order is not in the local archive.';
      default:
        return 'No purchase order linked to this serial.';
    }
  })();

  return (
    <div className="max-w-7xl mx-auto">
      <button onClick={() => router.back()} className="text-blue-600 hover:underline text-sm">← Back</button>

      <div className="mt-4 bg-white rounded border">
        <div className="p-6 border-b">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-xl font-bold font-mono">{s.serial_number}</h1>
              <p className="text-gray-500 mt-1">
                Serial ID: <span className="font-mono">{s.id}</span>
                {s.line_item_id && <> · Line Item: <span className="font-mono">{s.line_item_id}</span></>}
              </p>
              <p className="text-gray-500 mt-1">
                Created: {fmtDate(s.created_at)} · Updated: {fmtDate(s.updated_at)}
              </p>
            </div>
            <div className="flex flex-col items-end gap-2">
              {s.status && <Badge variant={s.status === 'Sold' ? 'info' : s.status === 'In Stock' ? 'success' : 'default'}>{s.status}</Badge>}
            </div>
          </div>
        </div>

        <CollapsibleSection title="Product">
          {product ? (
            <>
              <Link href={`/products/${product.id}`} className="text-blue-600 hover:underline font-medium">
                {product.name || '(unnamed)'}
              </Link>
              <p className="text-gray-500 text-sm mt-1">Product ID: <span className="font-mono">{product.id}</span></p>
              <RawJsonView rawJson={product.raw_json} label="Product Raw JSON" />
            </>
          ) : (
            <Empty>Product record missing.</Empty>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Purchase Order" count={purchaseOrders.length}>
          {purchaseOrders.length > 0 ? purchaseOrders.map((po: any) => {
            const poLineItem = po?.line_items?.find?.((li: any) => String(li.product_id) === String(product?.id)) || null;
            const vendorName = !po.vendor ? null
              : typeof po.vendor === 'string' ? po.vendor
              : (po.vendor.name || po.vendor.business_name || null);
            return (
              <div key={po.id} className="mb-4 last:mb-0">
                {po.missing ? (
                  <p className="text-gray-700">PO <span className="font-mono">{po.id}</span> <span className="text-gray-400 text-xs">(not in the local archive)</span></p>
                ) : (
                  <Link href={`/purchase-orders/${po.id}`} className="text-blue-600 hover:underline font-medium">
                    PO #{po.number || po.id}
                  </Link>
                )}
                <p className="text-gray-500 text-sm mt-1">
                  ID: <span className="font-mono">{po.id}</span>
                  {po.status && <> · <Badge variant={po.status === 'Finished' ? 'success' : 'default'}>{po.status}</Badge></>}
                  {po.total != null && po.total !== '' && <> · Total: {fmtMoney(po.total)}</>}
                  {po.created_at && <> · {fmtDate(po.created_at)}</>}
                </p>
                {vendorName && <p className="text-gray-500 text-sm mt-1">Vendor: {vendorName}</p>}
                {poLineItem && (
                  <p className="text-gray-500 text-sm mt-1">
                    Line: {poLineItem.sku ? <span className="font-mono">{poLineItem.sku}</span> : null}
                    {poLineItem.sku ? ' · ' : ''}
                    {poLineItem.cost != null && <>cost {fmtMoney(poLineItem.cost)}</>}
                  </p>
                )}
                {po.raw_json && <RawJsonView rawJson={po.raw_json} label="PO Raw JSON" />}
                {!po.raw_json && po.line_items && <RawJsonView rawJson={JSON.stringify(po)} label="PO Raw JSON" />}
              </div>
            );
          }) : (
            <Empty>{poEmptyMessage}</Empty>
          )}
          {purchaseOrders.length > 0 && (
            <p className="text-xs text-gray-400 mt-1">Read from the local serial-history archive.</p>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Invoice" count={invoices.length}>
          {invoices.length > 0 ? invoices.map((invoice: any) => (
            <div key={invoice.id} className="mb-4 last:mb-0">
              {invoice.missing ? (
                <p className="text-gray-700">Invoice <span className="font-mono">{invoice.id}</span> <span className="text-gray-400 text-xs">(not in the local archive)</span></p>
              ) : (
                <Link href={`/invoices/${invoice.id}`} className="text-blue-600 hover:underline font-medium">
                  Invoice #{invoice.number}
                </Link>
              )}
              <p className="text-gray-500 text-sm mt-1">
                ID: <span className="font-mono">{invoice.id}</span>
                {invoice.total != null && <> · Total: {fmtMoney(invoice.total)}</>}
                {invoice.is_paid != null && <> · {invoice.is_paid ? 'Paid' : 'Unpaid'}</>}
                {invoice.created_at && <> · {fmtDate(invoice.created_at)}</>}
              </p>
              {invoice.raw_json && <RawJsonView rawJson={invoice.raw_json} label="Invoice Raw JSON" />}
            </div>
          )) : (
            <Empty>No invoice linked to this serial{hasLinks ? '.' : ' and no other linked entities found.'}</Empty>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Ticket" count={tickets.length}>
          {tickets.length > 0 ? tickets.map((ticket: any) => (
            <div key={ticket.id} className="mb-4 last:mb-0">
              {ticket.missing ? (
                <p className="text-gray-700">Ticket <span className="font-mono">{ticket.id}</span> <span className="text-gray-400 text-xs">(not in the local archive)</span></p>
              ) : (
                <Link href={`/tickets/${ticket.id}`} className="text-blue-600 hover:underline font-medium">
                  Ticket #{ticket.number}
                </Link>
              )}
              <p className="text-gray-500 text-sm mt-1">
                ID: <span className="font-mono">{ticket.id}</span>
                {ticket.status && <> · <Badge variant={ticket.status === 'Resolved' ? 'success' : 'default'}>{ticket.status}</Badge></>}
                {ticket.priority && <> · {ticket.priority}</>}
              </p>
              {ticket.subject && <p className="text-gray-700 mt-1">{ticket.subject}</p>}
              {ticket.customer_business_then_name && <p className="text-gray-500 text-sm mt-1">{ticket.customer_business_then_name}</p>}
              {ticket.raw_json && <RawJsonView rawJson={ticket.raw_json} label="Ticket Raw JSON" />}
            </div>
          )) : (
            <Empty>No ticket linked to this serial.</Empty>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Estimate" count={estimates.length}>
          {estimates.length > 0 ? estimates.map((estimate: any) => (
            <div key={estimate.id} className="mb-4 last:mb-0">
              {estimate.missing ? (
                <p className="text-gray-700">Estimate <span className="font-mono">{estimate.id}</span> <span className="text-gray-400 text-xs">(not in the local archive)</span></p>
              ) : (
                <Link href={`/estimates/${estimate.id}`} className="text-blue-600 hover:underline font-medium">
                  Estimate #{estimate.number}
                </Link>
              )}
              <p className="text-gray-500 text-sm mt-1">
                ID: <span className="font-mono">{estimate.id}</span>
                {estimate.status && <> · {estimate.status}</>}
                {estimate.total != null && <> · {fmtMoney(estimate.total)}</>}
              </p>
              {estimate.raw_json && <RawJsonView rawJson={estimate.raw_json} label="Estimate Raw JSON" />}
            </div>
          )) : (
            <Empty>No estimate linked to this serial.</Empty>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Asset" count={assets.length}>
          {assets.length > 0 ? assets.map((asset: any) => (
            <div key={asset.id} className="mb-4 last:mb-0">
              {asset.missing ? (
                <p className="text-gray-700">Asset <span className="font-mono">{asset.id}</span> <span className="text-gray-400 text-xs">(not in the local archive)</span></p>
              ) : (
                <Link href={`/assets/${asset.id}`} className="text-blue-600 hover:underline font-medium">
                  {asset.name || '(unnamed asset)'}
                </Link>
              )}
              <p className="text-gray-500 text-sm mt-1">
                ID: <span className="font-mono">{asset.id}</span>
                {asset.asset_type && <> · {asset.asset_type}</>}
                {asset.customer_id && <> · Customer: <span className="font-mono">{asset.customer_id}</span></>}
              </p>
              {asset.raw_json && <RawJsonView rawJson={asset.raw_json} label="Asset Raw JSON" />}
            </div>
          )) : (
            <Empty>No asset carries this serial.</Empty>
          )}
        </CollapsibleSection>

        {customers.length > 0 && (
          <CollapsibleSection title="Customer" count={customers.length}>
            {customers.map((customer: any) => (
              <div key={customer.id} className="mb-3 last:mb-0">
                {customer.missing ? (
                  <p className="text-gray-700">Customer <span className="font-mono">{customer.id}</span> <span className="text-gray-400 text-xs">(not in the local archive)</span></p>
                ) : (
                  <Link href={`/customers/${customer.id}`} className="text-blue-600 hover:underline font-medium">
                    {customer.business_then_name || customer.business_name || customer.fullname || `Customer ${customer.id}`}
                  </Link>
                )}
                <p className="text-gray-500 text-sm mt-1">ID: <span className="font-mono">{customer.id}</span></p>
              </div>
            ))}
          </CollapsibleSection>
        )}

        <RawJsonView rawJson={s.raw_json} label="Serial Raw JSON" />
      </div>
    </div>
  );
}
