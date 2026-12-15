from dotenv import load_dotenv
import os
import psycopg2

load_dotenv()

SBpassword = os.getenv("SUPABASE_PASSWORD")


conn = psycopg2.connect(
    host="aws-1-ap-southeast-2.pooler.supabase.com",
    dbname="postgres",
    user="postgres.gpnbzrsyibthzwwihtih",
    password=SBpassword,
    port=6543,
    sslmode="require"
)

cur = conn.cursor()
cur.execute("SELECT now();")
print(cur.fetchone())

conn.close()
