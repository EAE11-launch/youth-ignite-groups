/* ==========================================================================
   YOUTH IGNITE 2026 - LIVE CLOUD SMALL GROUP SYNC API (Vercel Fluid Compute)
   Fetches the latest parsed roster directly from the private Google Sheet via
   Google Apps Script Web App, cached at Vercel Edge CDN for 60s (SWR 1 hr).
   ========================================================================== */

export async function GET() {
  const syncUrl = process.env.SHEET_SYNC_URL;
  const syncKey = process.env.SHEET_SYNC_KEY;

  if (!syncUrl || !syncKey) {
    return Response.json(
      { ok: false, fallback: true, reason: 'cloud_sync_not_configured' },
      {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  try {
    const endpoint = new URL(syncUrl);
    endpoint.searchParams.set('key', syncKey);

    const upstream = await fetch(endpoint.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'YouthIgnite2026-VercelCloudSync/1.0',
      },
      signal: AbortSignal.timeout(12000),
    });

    if (!upstream.ok) {
      console.error('[api/groups] Upstream Google Apps Script HTTP error:', upstream.status);
      return Response.json(
        { ok: false, fallback: true, reason: 'upstream_http_' + upstream.status },
        {
          status: 502,
          headers: {
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    const payload = await upstream.json();

    if (!payload || !Array.isArray(payload.groups) || payload.groups.length === 0) {
      console.error('[api/groups] Upstream returned invalid or empty groups payload:', payload?.error || 'empty');
      return Response.json(
        { ok: false, fallback: true, reason: 'invalid_payload' },
        {
          status: 502,
          headers: {
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    return Response.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=3600',
        'X-Sync-Source': 'google-sheets-cloud',
      },
    });
  } catch (err) {
    console.error('[api/groups] Live cloud sheet fetch failed:', err instanceof Error ? err.message : String(err));
    return Response.json(
      { ok: false, fallback: true, reason: 'fetch_exception' },
      {
        status: 502,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  }
}
