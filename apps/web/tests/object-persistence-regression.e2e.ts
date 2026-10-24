import { test } from "@playwright/test";
import "./personalPersistence.e2e";

// These existing fault tests deliberately import source modules in an isolated
// browser, without creating an Editor that could mask an IndexedDB failure.
test.use({ baseURL: process.env.WA_OBJECT_UX_FACTORY_URL });
test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 오브젝트 저장 회귀 task 전용");
