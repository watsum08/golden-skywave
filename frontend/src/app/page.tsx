/**
import { supabase } from "@/lib/supabaseClient";

export default async function Home() {
  const { data, error } = await supabase
    .schema("lockhub")
    .from("Operations")
    .select("id")
    .limit(1);

  if (error) {
    return <pre>Error: {JSON.stringify(error, null, 2)}</pre>;
  }

  return (
    <main className="p-6">
      <h1 className="text-2xl font-bold">Supabase Connected ✅</h1>
      <p>Fetched rows: {data.length}</p>
    </main>
  );
}
**/

import { Card, CardContent, CardTitle } from "@/components/ui/card";

export default async function Home() {
  return (
    <main className="p-6">
      <h1 className="text-2xl font-bold mb-4">Dashboard</h1>

      <div className="flex items-center justify-between">
        <div>
          <CardTitle>Reservations</CardTitle>
          <Card className="w-full max-w-sm relative">
            <CardContent>Guest, Room, Date</CardContent>
          </Card>
        </div>

        <div>
          <CardTitle>Guests</CardTitle>
          <Card className="w-full max-w-sm relative">
            <CardContent>Name, Room</CardContent>
          </Card>
        </div>

        <div>
          <CardTitle>Rooms</CardTitle>
          <Card className="w-full max-w-sm relative">
            <CardContent>Room, Floor, Status</CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}
