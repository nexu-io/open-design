import { restoreHandoffProducts } from './scenario/productLibrary';
import { takeCarriedProducts } from './utils/draftCarry';

const carry = takeCarriedProducts();
if (carry && restoreHandoffProducts(carry.products, carry.scope)) {
  // The server checks the carried owner against the live session. Keep the scoped queue for a later retry on failure.
  void import('./scenario/productStore')
    .then(({ importHandoffProducts }) => importHandoffProducts(carry.scope))
    .catch(() => console.warn('[products] Deferred handoff import'));
}
