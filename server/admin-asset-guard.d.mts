import type { IncomingMessage } from "node:http";

export function isProtectedAdminDevPath(rawUrl: string | undefined): boolean;
export function isProtectedAdminProdAssetPath(pathname: string | undefined): boolean;
export function verifyAdminFromNodeRequest(req: IncomingMessage): Promise<boolean>;
