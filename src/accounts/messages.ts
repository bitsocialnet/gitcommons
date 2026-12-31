import { getForgeAccountErrorCode } from "@bitsocial/account-client";

export const PASSWORD_MIN_LENGTH = 8;

/** Whether these seconds make a date. A service can send any number, and one that is too high is "Invalid Date". */
export const isTimestamp = (seconds: unknown): seconds is number =>
  typeof seconds === "number" && seconds > 0 && !Number.isNaN(new Date(seconds * 1000).getTime());

// The day a refused connection has room for a new account again. It is a midnight in UTC, so the local
// day after the word "after" is never too early.
function retryDay(cause: unknown) {
  const retryAt = cause instanceof Error && "retryAt" in cause ? cause.retryAt : undefined;
  return isTimestamp(retryAt)
    ? new Date(retryAt * 1000).toLocaleDateString(undefined, { dateStyle: "long" })
    : undefined;
}

/** Why the account service refused, in our own words. The service's text is never shown. */
export function accountMessage(cause: unknown, password: string) {
  const code = getForgeAccountErrorCode(cause);
  switch (code) {
    case "invalid_code":
    case "invalid_mfa":
      return "Invalid code. Try again.";
    case "email_unverified":
      return "Sign-up is incomplete. Sign up again with the same key to get a new verification code.";
    case "invalid_login":
      return "Incorrect email or password.";
    case "email_taken":
      return "This email already has an account. Log in instead.";
    case "invalid_email":
      return "Enter a valid email address.";
    case "invalid_password":
      return [...password].length < PASSWORD_MIN_LENGTH
        ? `Use at least ${PASSWORD_MIN_LENGTH} characters.`
        : "This password contains unsupported characters.";
    case "invalid_service":
      return "That account service did not answer like a Bitsocial account service.";
    case "antispam_failed":
      return "Cloudflare's bot check could not verify this browser. Try again, check this device's date and time, or try without a VPN or browser extensions.";
    case "connection_restricted":
      return "New accounts cannot be created over a VPN, proxy, iCloud Private Relay or datacenter connection. Turn it off and try again; after that you can log in from any connection.";
    case "connection_check_unavailable":
      return "The connection check is not available right now. Try again in a few minutes.";
    case "address_limit": {
      const day = retryDay(cause);
      return `This connection has reached its limit of new accounts. Log in to an account you have, or try again ${day ? "after " + day : "later"}.`;
    }
    case "rate_limited":
      return "Too many attempts. Wait a few minutes and try again.";
    case "request_failed":
      return "The account service could not be reached. Try again later.";
    default:
      return "Request failed · " + code.replaceAll("_", " ");
  }
}
