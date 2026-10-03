// Strip personal data and bulky irrelevant parts from initialData before saving
// fixtures or raw JSON. Seller names / phone numbers must never be stored.

export function sanitizeAdData(d: any): any {
  const ad = structuredClone(d?.adDetail?.data?.ad ?? null);
  if (ad) {
    delete ad.contactCard;
    delete ad.account;
    delete ad.shop;
    if (ad.location) ad.location = stripGeo(ad.location);
  }
  return { adDetail: { type: d?.adDetail?.type, data: { ad } } };
}

export function sanitizeListData(d: any): any {
  const data = structuredClone(d?.serp?.ads?.data ?? null);
  if (data) {
    delete data.categories;
    delete data.contentSnippet;
    delete data.internalLinks;
    for (const k of Object.keys(data.locations ?? {})) data.locations[k] = stripGeo(data.locations[k]);
  }
  return { serp: { ads: { type: d?.serp?.ads?.type, data } } };
}

function stripGeo(l: any): any {
  if (!l || typeof l !== 'object') return l;
  const { geography, ...rest } = l;
  if (rest.parent) rest.parent = stripGeo(rest.parent);
  return rest;
}
