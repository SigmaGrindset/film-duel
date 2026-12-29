import { startFakeServices } from "./scripts/fake-services";

export default async function setup() {
  const fake = await startFakeServices(Number(new URL(process.env.TMDB_URL!).port));
  return fake.stop;
}
