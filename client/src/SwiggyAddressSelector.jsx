import { useEffect, useState } from 'react';
import { MapPin, RefreshCw } from 'lucide-react';

function messageFor(error) {
  if (error.code === 'SWIGGY_ACCOUNT_NOT_CONNECTED' ||
      error.code === 'SWIGGY_NOT_CONNECTED') {
    return 'No Swiggy account is linked to this CampusBite student.';
  }
  if (error.code === 'SWIGGY_OAUTH_REAUTH_REQUIRED') {
    return 'Your Swiggy session needs to be reconnected before addresses can be loaded.';
  }
  if (error.code === 'SWIGGY_MCP_AUTHENTICATION_FAILED' ||
      error.code === 'SWIGGY_ACCOUNT_EXPIRED') {
    return 'The linked Swiggy session could not be authenticated. Reconnect the Swiggy account and try again.';
  }
  if (error.code === 'SWIGGY_OAUTH_UNAVAILABLE') {
    return 'Live Swiggy address access is unavailable until delegated OAuth is approved and configured.';
  }
  if (error.code === 'SWIGGY_ADDRESS_TOOL_UNAVAILABLE') {
    return 'The Swiggy MCP server does not currently provide address retrieval.';
  }
  if (error.status === 401) return 'Your CampusBite session has expired. Sign in again.';
  return error.message;
}

export default function SwiggyAddressSelector({
  api,
  token,
  onReady,
  onSelectionChange
}) {
  const [addresses, setAddresses] = useState([]);
  const [selectedAddress, setSelectedAddress] = useState(null);
  const [pagination, setPagination] = useState(null);
  const [mode, setMode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function request(path, options = {}) {
    const response = await fetch(`${api}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const requestError = new Error(body.error || 'Could not load Swiggy addresses.');
      requestError.code = body.code;
      requestError.status = response.status;
      throw requestError;
    }
    return body;
  }

  async function loadAddresses(page = 1, append = false) {
    setLoading(true);
    setError('');
    try {
      const result = await request(`?page=${page}&pageSize=10`);
      setMode(result.mode);
      setSelectedAddress(result.selectedAddress || null);
      setPagination(result.pagination);
      setAddresses(current => append
        ? [...current, ...result.addresses]
        : result.addresses);
      onReady?.(result.mode, result.selectedAddress || null);
    } catch (requestError) {
      setError(messageFor(requestError));
      if (!append) {
        setAddresses([]);
        setSelectedAddress(null);
        setPagination(null);
      }
      onReady?.(null, null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAddresses();
  }, [api, token]);

  async function selectAddress(address) {
    setSaving(true);
    setError('');
    try {
      const result = await request('/selected', {
        method: 'PUT',
        body: JSON.stringify({ addressId: address.id })
      });
      setSelectedAddress(result.selectedAddress);
      setMode(result.mode);
      onReady?.(result.mode, result.selectedAddress);
      onSelectionChange?.(result.selectedAddress);
    } catch (requestError) {
      setError(messageFor(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function clearSelection() {
    setSaving(true);
    setError('');
    try {
      const result = await request('/selected', { method: 'DELETE' });
      setSelectedAddress(null);
      onReady?.(result.mode, null);
      onSelectionChange?.(null);
    } catch (requestError) {
      setError(messageFor(requestError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="swiggy-address-selector" aria-labelledby="swiggy-address-title">
      <div className="swiggy-address-heading">
        <div>
          <span className="section-kicker">SWIGGY DELIVERY</span>
          <h3 id="swiggy-address-title">Choose a delivery address</h3>
          <p>Swiggy account addresses only; these are separate from your CampusBite profile.</p>
        </div>
        <button
          type="button"
          className="bb-outline"
          onClick={() => loadAddresses()}
          disabled={loading || saving}
        >
          <RefreshCw size={14} /> {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {mode === 'mock' && (
        <p className="restaurant-demo-notice" role="note">
          Illustrative mock addresses — these are not real Swiggy account addresses.
        </p>
      )}
      {error && <p className="swiggy-address-error" role="alert">{error}</p>}
      {selectedAddress && (
        <div className="swiggy-address-selected">
          <MapPin size={16} aria-hidden="true" />
          <span><b>Selected address</b>{selectedAddress.addressLine}</span>
          <button type="button" onClick={clearSelection} disabled={saving}>
            Clear
          </button>
        </div>
      )}

      {!loading && !error && addresses.length === 0 && (
        <p className="swiggy-address-empty">No Swiggy delivery addresses were returned for this account.</p>
      )}
      {addresses.length > 0 && (
        <div className="swiggy-address-list">
          {addresses.map(address => (
            <article className="swiggy-address-option" key={address.id}>
              <span><MapPin size={15} aria-hidden="true" />{address.addressLine}</span>
              {(address.addressCategory || address.addressTag) && (
                <small>{address.addressCategory || address.addressTag}</small>
              )}
              <button
                type="button"
                onClick={() => selectAddress(address)}
                disabled={saving || selectedAddress?.id === address.id}
                aria-pressed={selectedAddress?.id === address.id}
              >
                {selectedAddress?.id === address.id ? 'Selected' : 'Use this address'}
              </button>
            </article>
          ))}
        </div>
      )}
      {pagination?.hasMore && (
        <button
          type="button"
          className="restaurant-more"
          onClick={() => loadAddresses(pagination.page + 1, true)}
          disabled={loading || saving}
        >
          {loading ? 'Loading…' : 'Load more addresses'}
        </button>
      )}
    </section>
  );
}
