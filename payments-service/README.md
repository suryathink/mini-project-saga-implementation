```
npm install
cp .env.example .env   # optional: PAYMENT_SUCCESS=true for the success path
npm run dev
```

```
open http://localhost:3001
```

`PAYMENT_SUCCESS=true` simulates a successful payment. Leave it unset (or any other value) to simulate a failure and trigger the saga's compensation path.
