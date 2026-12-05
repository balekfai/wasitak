// نقطة التجميع: استيراد المعالجات يسجل المسارات. في Next.js:
//   app/api/[...path]/route.ts  →  import { dispatch } from '@/server'; export const GET = dispatch, POST = dispatch, ...
import './handlers/public.js';
import './handlers/buyer.js';
import './handlers/merchant.js';
import './handlers/admin.js'; import './handlers/ads.js';
import './handlers/agent.js';
import './handlers/notifications.js';
import './handlers/chat.js';
import './handlers/support.js';
import './handlers/wallet.js';
import './handlers/restaurants.js';
export { dispatch } from './core.js';
