import { decodeEncryptionKey } from './tokenCipher.js';

const isTrue = value => String(value || '').trim().toLowerCase() === 'true';

function validCallback(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    return (url.protocol === 'https:' || localHttp) && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function validSwiggyUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === 'https://mcp.swiggy.com' &&
      !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

export function getSwiggyConfig(env = process.env) {
  const mode = String(env.SWIGGY_MCP_MODE || 'mock').trim().toLowerCase();
  if (!['mock', 'live'].includes(mode)) {
    throw new Error('SWIGGY_MCP_MODE must be either mock or live.');
  }

  const redirectUri = String(env.SWIGGY_OAUTH_REDIRECT_URI || '').trim();
  const encryptionKey = String(env.SWIGGY_TOKEN_ENCRYPTION_KEY || '');
  const oauthEnabledSetting = isTrue(env.SWIGGY_OAUTH_ENABLED);
  const approvalConfirmed = isTrue(env.SWIGGY_OAUTH_APPROVED);
  const oauthResourceMetadataUrl = String(
    env.SWIGGY_OAUTH_RESOURCE_METADATA_URL ||
    'https://mcp.swiggy.com/.well-known/oauth-protected-resource'
  ).trim();
  const oauthServerMetadataUrl = String(
    env.SWIGGY_OAUTH_SERVER_METADATA_URL ||
    'https://mcp.swiggy.com/.well-known/oauth-authorization-server'
  ).trim();
  const oauthLogoutUrl = String(
    env.SWIGGY_OAUTH_LOGOUT_URL || 'https://mcp.swiggy.com/auth/logout'
  ).trim();
  const swiggyMetadataConfigured = validSwiggyUrl(oauthResourceMetadataUrl) &&
    validSwiggyUrl(oauthServerMetadataUrl) && validSwiggyUrl(oauthLogoutUrl);

  let oauthUnavailableReason = '';
  if (mode !== 'live') oauthUnavailableReason = 'mock_mode';
  else if (!oauthEnabledSetting) oauthUnavailableReason = 'oauth_disabled';
  else if (!approvalConfirmed) oauthUnavailableReason = 'approval_not_confirmed';
  else if (!validCallback(redirectUri)) oauthUnavailableReason = 'redirect_uri_missing_or_invalid';
  else if (!swiggyMetadataConfigured) oauthUnavailableReason = 'swiggy_metadata_url_invalid';
  else if (!decodeEncryptionKey(encryptionKey)) oauthUnavailableReason = 'encryption_key_missing_or_invalid';

  return {
    mode,
    liveUrl: String(env.SWIGGY_MCP_LIVE_URL || 'https://mcp.swiggy.com/food').trim(),
    oauth: {
      enabled: oauthUnavailableReason === '',
      unavailableReason: oauthUnavailableReason,
      redirectUri,
      resourceMetadataUrl: oauthResourceMetadataUrl,
      serverMetadataUrl: oauthServerMetadataUrl,
      logoutUrl: oauthLogoutUrl,
      encryptionKey
    },
    maxToolNameLength: 100,
    maxArgumentsBytes: 32 * 1024
  };
}
