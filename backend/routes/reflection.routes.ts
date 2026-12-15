import { Router } from "express";
import { createReflection, deleteReflection, listReflections } from "../controller/reflection.controller";

const router = Router();

router.get("/", listReflections);
router.post("/", createReflection);
router.delete("/:id", deleteReflection);

export default router;