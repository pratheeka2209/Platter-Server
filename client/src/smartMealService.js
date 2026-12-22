export async function fetchSmartMeals(apiBase, token, preferences) {
  const response = await fetch(`${apiBase}/smart-meals/recommend`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(preferences)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not load meal recommendations.');
  return body;
}
