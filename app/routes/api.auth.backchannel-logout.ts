import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { handleBackchannelLogoutRequest } from "~/lib/server/backchannel-logout.server";

export async function loader({ request }: LoaderFunctionArgs) {
  return handleBackchannelLogoutRequest(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return handleBackchannelLogoutRequest(request);
}
