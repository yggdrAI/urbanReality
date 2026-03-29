
public class Methods {
    static int logic(int x ,int u) {
        int z;
        if (x > u) {
            z = x + u;
        } else {
            z = (x + u) * 5;
        }
        return z;
    }
    public static void main(String[] args) {
        int a = 876;
        int b = 4;
        int c;
        c = logic(a, b);
        System.out.println(c);
    }

}
