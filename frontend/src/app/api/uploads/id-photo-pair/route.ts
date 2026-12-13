import { uploadPhotoPair } from "@/lib/id-photo-pair";

// Support phone forms that were already open before the route change.
export async function POST(request: Request) {
  return uploadPhotoPair(request);
}
