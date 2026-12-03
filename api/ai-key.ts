export const runtime = 'edge';

export async function GET() {
  const key = process.env.ZVENO_API || '';
  return new Response(JSON.stringify({ key }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}
