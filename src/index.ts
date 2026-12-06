import express, { type Express, type Request, type Response } from 'express';

const app: Express = express();

app.get('/', (req: Request, res: Response) => {
    console.log(req.body);
    res.send('Hello World!');
});

app.listen(3000);