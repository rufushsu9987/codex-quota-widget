#!/usr/bin/env node
import { randomBytes } from "node:crypto";

const token = () => randomBytes(32).toString("base64url");
console.log(`INGEST_TOKEN=${token()}`);
console.log(`READ_TOKEN=${token()}`);
