import {NextResponse} from 'next/server';

// Retired: use the independent, MFA-protected Super Admin stop endpoint.
export const POST=()=>NextResponse.json({error:'not_found'},{status:404,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
