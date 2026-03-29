public class SUm {
    public static void main(String[] args) {
        float []  marks = {45, 78, 89, 90, 34};
        float sum = 0;
        for(int i=0; i<marks.length; i++) {
            sum += marks[i];
        }
        System.out.print(sum);
    }

}
