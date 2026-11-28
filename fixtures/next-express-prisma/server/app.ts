import express, { Router } from "express";
import { listProducts } from "./services/products";

const app = express();
const productsRouter = Router();

productsRouter.get("/products", async (_request, response) => {
  response.json(await listProducts());
});

app.use("/api", productsRouter);
app.listen(4100, "127.0.0.1");
