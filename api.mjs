import { getStore } from '@netlify/blobs';
import { handle } from '../../lib/rooms.mjs';

export default async (req) => handle(req, getStore({ name: 'sunduk-rooms', consistency: 'strong' }));
export const config = { path: '/api' };
