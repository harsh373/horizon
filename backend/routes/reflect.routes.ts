import { Router } from "express";
import { reflect } from "../controller/reflect.controller";

const router = Router();

router.post("/", reflect);

export default router;