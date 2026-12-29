import { startFakeServices } from "./fake-services";

void startFakeServices(Number(process.argv[2])).then(() => console.log(`Fake services on port ${process.argv[2]}`));
