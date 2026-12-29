// A bare number in stderr may be a tenant, turn or process identifier.
const paymentStatus = /\b(?:http(?: status)?|status(?: code)?|(?:api )?error)[ :]+402\b/i;
const exhaustedQuota = /usage limit|credit balance|insufficient[_ ](?:quota|balance|credits?|funds)|out of credits|quota[_ ]exceeded|plan quota is used up|exceeded your (?:current )?quota|payment[_ ]required/i;

export function isAgentQuotaExhausted(message: string, code = '', status?: number): boolean {
  return status === 402 || code === '402' || paymentStatus.test(message)
    || exhaustedQuota.test(code) || exhaustedQuota.test(message);
}
