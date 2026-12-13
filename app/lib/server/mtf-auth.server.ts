export const MTF_AUTH_ISSUER = "https://auth.mtf.mom/realms/prod";
const DEV_CLIENT_ID = "app_T9DdP4daOW0VbgzDfnQ2";

export function getMtfOidcConfig() {
  const dev = process.env.DEV_MODE === "1" || process.env.NODE_ENV === "development";
  return {
    issuer: MTF_AUTH_ISSUER,
    wellKnown: `${MTF_AUTH_ISSUER}/.well-known/openid-configuration`,
    clientId: dev
      ? DEV_CLIENT_ID
      : process.env.MTF_AUTH_CLIENT_ID?.trim() || "app_JHQwKlsILxN1Y9hnZ6Rf",
    clientSecret: dev ? undefined : process.env.MTF_AUTH_CLIENT_SECRET?.trim(),
    adminRole: process.env.MTF_AUTH_ADMIN_ROLE?.trim() || "inlands-admin",
    dev,
  };
}
